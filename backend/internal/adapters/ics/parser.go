package ics

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
	_ "time/tzdata"

	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
	"github.com/fede9k/Timeline-Calendar/backend/internal/ports"
)

const (
	// MaxICSBytes bounds incoming .ics payloads to 1 MiB for memory DoS protection.
	MaxICSBytes = 1 << 20
	// MaxComponents bounds the maximum number of VEVENT and VTODO components per feed.
	MaxComponents = 2000

	maxNestingDepth    = 16
	maxTotalBlocks     = MaxComponents * 8
	maxUIDBytes        = 512
	maxDurationTextLen = 64
	maxIANAZoneNameLen = 64
	maxRFC5545Duration = 366 * 24 * time.Hour
)

var (
	ErrICSTooLarge       = errors.New("ics payload exceeds 1 MiB limit")
	ErrTooManyComponents = errors.New("ics payload exceeds 2000 component limit")
	ErrInvalidCalendar   = errors.New("malformed RFC 5545 VCALENDAR stream")
	ErrMissingUID        = errors.New("RFC 5545 component missing required UID property")
	ErrMissingDTStart    = errors.New("RFC 5545 VEVENT missing required DTSTART property")
	ErrInvalidDateTime   = errors.New("malformed RFC 5545 date or date-time value")
	ErrInvalidDuration   = errors.New("malformed RFC 5545 DURATION value")
	ErrInvalidTimeRange  = errors.New("RFC 5545 component end timestamp precedes start timestamp")
)

// Parser implements zero-dependency read-only RFC 5545 .ics parsing.
type Parser struct{}

var _ ports.ICSFeedImporter = (*Parser)(nil)

// NewParser constructs a stateless RFC 5545 read-only parser.
func NewParser() *Parser {
	return &Parser{}
}

// ParseReadOnlyFeed extracts protocol classification metadata for all VEVENT and VTODO items.
func (p *Parser) ParseReadOnlyFeed(ctx context.Context, rawICS []byte) ([]model.RFC5545ItemMeta, error) {
	items, err := p.ParseItems(ctx, rawICS)
	if err != nil {
		return nil, err
	}
	metas := make([]model.RFC5545ItemMeta, len(items))
	for i, item := range items {
		metas[i] = item.Meta
	}
	return metas, nil
}

// ParseItems parses and classifies all VEVENT and VTODO items from rawICS with context cancellation check.
func (p *Parser) ParseItems(ctx context.Context, rawICS []byte) ([]ports.ParsedICSItem, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	return Parse(rawICS)
}

type componentBuilder struct {
	componentType string
	uid           string
	summary       string
	description   string
	location      string
	transp        string
	rrule         string
	organizer     string
	attendees     []string

	startUTC      time.Time
	startDateOnly bool
	hasStart      bool

	endUTC   time.Time
	hasEnd   bool
	dueUTC   time.Time
	hasDue   bool
	duration time.Duration
	hasDur   bool
}

// Parse executes RFC 5545 §3.1 unfolding, property/parameter decoding, text unescaping, and Zero-Tagging classification.
func Parse(rawICS []byte) ([]ports.ParsedICSItem, error) {
	if len(rawICS) > MaxICSBytes {
		return nil, ErrICSTooLarge
	}

	trimmed := bytes.TrimPrefix(rawICS, []byte{0xEF, 0xBB, 0xBF})
	if len(bytes.TrimSpace(trimmed)) == 0 {
		return nil, ErrInvalidCalendar
	}

	unfolded := unfoldLines(trimmed)
	lines := strings.Split(unfolded, "\n")

	var (
		stack          []string
		active         *componentBuilder
		items          = make([]ports.ParsedICSItem, 0)
		componentCount = 0
		totalBlocks    = 0
		sawCalendar    = false
	)

	for idx, rawLine := range lines {
		lineNum := idx + 1
		if strings.TrimSpace(rawLine) == "" {
			continue
		}

		propName, params, propVal, err := parseContentLine(rawLine)
		if err != nil {
			return nil, fmt.Errorf("line %d: %w", lineNum, err)
		}

		if propName == "BEGIN" {
			blockName := strings.ToUpper(strings.TrimSpace(propVal))
			if blockName == "" {
				return nil, fmt.Errorf("line %d: empty BEGIN target: %w", lineNum, ErrInvalidCalendar)
			}
			if len(stack) == 0 && blockName != "VCALENDAR" {
				return nil, fmt.Errorf("line %d: top-level component must be VCALENDAR: %w", lineNum, ErrInvalidCalendar)
			}
			if len(stack) >= maxNestingDepth {
				return nil, fmt.Errorf("line %d: excessive component nesting: %w", lineNum, ErrInvalidCalendar)
			}
			totalBlocks++
			if totalBlocks > maxTotalBlocks {
				return nil, ErrTooManyComponents
			}

			stack = append(stack, blockName)
			if blockName == "VCALENDAR" && len(stack) == 1 {
				sawCalendar = true
				continue
			}

			if len(stack) == 2 && (blockName == "VEVENT" || blockName == "VTODO") {
				componentCount++
				if componentCount > MaxComponents {
					return nil, ErrTooManyComponents
				}
				active = &componentBuilder{
					componentType: blockName,
					transp:        "OPAQUE",
				}
			}
			continue
		}

		if propName == "END" {
			blockName := strings.ToUpper(strings.TrimSpace(propVal))
			if len(stack) == 0 || stack[len(stack)-1] != blockName {
				return nil, fmt.Errorf("line %d: mismatched END:%s: %w", lineNum, blockName, ErrInvalidCalendar)
			}

			if len(stack) == 2 && active != nil && (blockName == "VEVENT" || blockName == "VTODO") {
				item, fErr := finalizeComponent(active)
				if fErr != nil {
					return nil, fmt.Errorf("line %d (%s): %w", lineNum, blockName, fErr)
				}
				items = append(items, item)
				active = nil
			}

			stack = stack[:len(stack)-1]
			continue
		}

		if len(stack) == 0 {
			return nil, fmt.Errorf("line %d: property outside VCALENDAR: %w", lineNum, ErrInvalidCalendar)
		}

		// Apply properties exclusively to the direct VEVENT/VTODO level (ignoring nested VALARM, VTIMEZONE, etc.).
		if len(stack) == 2 && active != nil {
			if err := applyComponentProperty(active, propName, params, propVal); err != nil {
				return nil, fmt.Errorf("line %d (%s): %w", lineNum, propName, err)
			}
		}
	}

	if !sawCalendar || len(stack) != 0 {
		return nil, ErrInvalidCalendar
	}

	return items, nil
}

// unfoldLines removes RFC 5545 §3.1 line folds (CRLF or LF immediately followed by SPACE or HTAB) at the byte level.
func unfoldLines(raw []byte) string {
	out := make([]byte, 0, len(raw))
	n := len(raw)
	for i := 0; i < n; {
		if raw[i] == '\r' && i+1 < n && raw[i+1] == '\n' {
			if i+2 < n && (raw[i+2] == ' ' || raw[i+2] == '\t') {
				i += 3
				continue
			}
			out = append(out, '\n')
			i += 2
			continue
		}
		if raw[i] == '\n' {
			if i+1 < n && (raw[i+1] == ' ' || raw[i+1] == '\t') {
				i += 2
				continue
			}
			out = append(out, '\n')
			i++
			continue
		}
		if raw[i] == '\r' {
			out = append(out, '\n')
			i++
			continue
		}
		out = append(out, raw[i])
		i++
	}
	return string(out)
}

func parseContentLine(line string) (string, map[string]string, string, error) {
	colonIdx := -1
	inQuotes := false
	for i := 0; i < len(line); i++ {
		switch line[i] {
		case '"':
			inQuotes = !inQuotes
		case ':':
			if !inQuotes {
				colonIdx = i
			}
		}
		if colonIdx >= 0 {
			break
		}
	}
	if inQuotes || colonIdx <= 0 {
		return "", nil, "", ErrInvalidCalendar
	}

	left := line[:colonIdx]
	value := line[colonIdx+1:]

	segments := splitUnquoted(left, ';')
	propName := strings.ToUpper(strings.TrimSpace(segments[0]))
	if propName == "" {
		return "", nil, "", ErrInvalidCalendar
	}

	var params map[string]string
	if len(segments) > 1 {
		params = make(map[string]string, len(segments)-1)
		for _, seg := range segments[1:] {
			eqIdx := strings.IndexByte(seg, '=')
			if eqIdx <= 0 {
				return "", nil, "", ErrInvalidCalendar
			}
			pKey := strings.ToUpper(strings.TrimSpace(seg[:eqIdx]))
			pVal := strings.TrimSpace(seg[eqIdx+1:])
			if len(pVal) >= 2 && pVal[0] == '"' && pVal[len(pVal)-1] == '"' {
				pVal = pVal[1 : len(pVal)-1]
			}
			if pKey == "" {
				return "", nil, "", ErrInvalidCalendar
			}
			params[pKey] = pVal
		}
	}

	return propName, params, value, nil
}

func splitUnquoted(s string, sep byte) []string {
	var parts []string
	start := 0
	inQuotes := false
	for i := 0; i < len(s); i++ {
		if s[i] == '"' {
			inQuotes = !inQuotes
			continue
		}
		if !inQuotes && s[i] == sep {
			parts = append(parts, s[start:i])
			start = i + 1
		}
	}
	parts = append(parts, s[start:])
	return parts
}

func applyComponentProperty(b *componentBuilder, propName string, params map[string]string, rawVal string) error {
	switch propName {
	case "UID":
		b.uid = strings.TrimSpace(unescapeText(rawVal))
	case "SUMMARY":
		b.summary = unescapeText(rawVal)
	case "DESCRIPTION":
		b.description = unescapeText(rawVal)
	case "LOCATION":
		b.location = unescapeText(rawVal)
	case "TRANSP":
		if strings.EqualFold(strings.TrimSpace(rawVal), "TRANSPARENT") {
			b.transp = "TRANSPARENT"
		} else {
			b.transp = "OPAQUE"
		}
	case "RRULE":
		b.rrule = strings.TrimSpace(rawVal)
	case "ORGANIZER":
		b.organizer = normalizeCalAddress(rawVal)
	case "ATTENDEE":
		addr := normalizeCalAddress(rawVal)
		if addr != "" {
			b.attendees = append(b.attendees, addr)
		}
	case "DTSTART":
		ts, dateOnly, err := parseDateTime(rawVal, params)
		if err != nil {
			return err
		}
		b.startUTC = ts
		b.startDateOnly = dateOnly
		b.hasStart = true
	case "DTEND":
		ts, _, err := parseDateTime(rawVal, params)
		if err != nil {
			return err
		}
		b.endUTC = ts
		b.hasEnd = true
	case "DUE":
		ts, _, err := parseDateTime(rawVal, params)
		if err != nil {
			return err
		}
		b.dueUTC = ts
		b.hasDue = true
	case "DURATION":
		dur, err := parseRFC5545Duration(rawVal)
		if err != nil {
			return err
		}
		b.duration = dur
		b.hasDur = true
	}
	return nil
}

func finalizeComponent(b *componentBuilder) (ports.ParsedICSItem, error) {
	if b.uid == "" {
		return ports.ParsedICSItem{}, ErrMissingUID
	}
	if len(b.uid) > maxUIDBytes {
		return ports.ParsedICSItem{}, ErrInvalidCalendar
	}

	hasExternalAttendees := false
	if len(b.attendees) > 0 {
		if b.organizer == "" {
			hasExternalAttendees = true
		} else {
			for _, att := range b.attendees {
				if !strings.EqualFold(att, b.organizer) {
					hasExternalAttendees = true
					break
				}
			}
		}
	}

	var (
		isAllDay    bool
		startUTC    = b.startUTC
		endUTC      = b.endUTC
		hasStart    = b.hasStart
		hasEnd      = b.hasEnd
		durationMin int64
	)

	if b.componentType == "VEVENT" {
		if !hasStart {
			return ports.ParsedICSItem{}, ErrMissingDTStart
		}
		isAllDay = b.startDateOnly

		switch {
		case hasEnd:
			if endUTC.Before(startUTC) {
				return ports.ParsedICSItem{}, ErrInvalidTimeRange
			}
		case b.hasDur:
			if b.duration < 0 {
				return ports.ParsedICSItem{}, ErrInvalidDuration
			}
			endUTC = startUTC.Add(b.duration)
			if endUTC.Before(startUTC) {
				return ports.ParsedICSItem{}, ErrInvalidTimeRange
			}
			hasEnd = true
		case isAllDay:
			endUTC = startUTC.AddDate(0, 0, 1)
			hasEnd = true
		default:
			endUTC = startUTC
			hasEnd = true
		}
		durationMin = int64(endUTC.Sub(startUTC) / time.Minute)
	} else {
		// VTODO component
		switch {
		case b.hasDur:
			durationMin = int64(b.duration / time.Minute)
			if hasStart && !hasEnd {
				endUTC = startUTC.Add(b.duration)
				hasEnd = true
			}
		case hasStart && hasEnd:
			if endUTC.Before(startUTC) {
				return ports.ParsedICSItem{}, ErrInvalidTimeRange
			}
			durationMin = int64(endUTC.Sub(startUTC) / time.Minute)
		case hasStart && b.hasDue:
			if b.dueUTC.Before(startUTC) {
				return ports.ParsedICSItem{}, ErrInvalidTimeRange
			}
			endUTC = b.dueUTC
			hasEnd = true
			durationMin = int64(endUTC.Sub(startUTC) / time.Minute)
		}
	}

	meta := model.RFC5545ItemMeta{
		ComponentType:        b.componentType,
		IsAllDay:             isAllDay,
		Transp:               b.transp,
		HasExternalAttendees: hasExternalAttendees,
		SourceReadonly:       true,
	}
	class := model.ClassifyRFC5545Item(meta)

	return ports.ParsedICSItem{
		Meta:        meta,
		Class:       class,
		UID:         b.uid,
		Summary:     b.summary,
		Description: b.description,
		Location:    b.location,
		RRule:       b.rrule,
		StartUTC:    startUTC,
		EndUTC:      endUTC,
		HasStart:    hasStart,
		HasEnd:      hasEnd,
		DurationMin: durationMin,
	}, nil
}

// unescapeText decodes RFC 5545 §3.3.11 escaped sequences (\n, \N, \,, \;, \\) in a single pass.
func unescapeText(s string) string {
	if !strings.ContainsRune(s, '\\') {
		return s
	}
	var sb strings.Builder
	sb.Grow(len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '\\' && i+1 < len(s) {
			switch s[i+1] {
			case 'n', 'N':
				sb.WriteByte('\n')
				i++
				continue
			case ',':
				sb.WriteByte(',')
				i++
				continue
			case ';':
				sb.WriteByte(';')
				i++
				continue
			case '\\':
				sb.WriteByte('\\')
				i++
				continue
			}
		}
		sb.WriteByte(s[i])
	}
	return sb.String()
}

func normalizeCalAddress(raw string) string {
	cleaned := strings.ToLower(strings.TrimSpace(raw))
	cleaned = strings.TrimPrefix(cleaned, "mailto:")
	return strings.TrimSpace(cleaned)
}

func parseDateTime(rawVal string, params map[string]string) (time.Time, bool, error) {
	val := strings.TrimSpace(rawVal)
	if val == "" {
		return time.Time{}, false, ErrInvalidDateTime
	}

	valueType := ""
	tzid := ""
	if params != nil {
		valueType = strings.ToUpper(strings.TrimSpace(params["VALUE"]))
		tzid = strings.TrimSpace(params["TZID"])
	}

	if valueType == "DATE" || (valueType == "" && len(val) == 8) {
		if len(val) != 8 {
			return time.Time{}, false, ErrInvalidDateTime
		}
		parsed, err := time.ParseInLocation("20060102", val, time.UTC)
		if err != nil {
			return time.Time{}, false, ErrInvalidDateTime
		}
		return parsed.UTC(), true, nil
	}

	if valueType != "" && valueType != "DATE-TIME" {
		return time.Time{}, false, ErrInvalidDateTime
	}

	if strings.HasSuffix(val, "Z") || strings.HasSuffix(val, "z") {
		normalized := val[:len(val)-1] + "Z"
		if len(normalized) != 16 {
			return time.Time{}, false, ErrInvalidDateTime
		}
		parsed, err := time.Parse("20060102T150405Z", normalized)
		if err != nil {
			return time.Time{}, false, ErrInvalidDateTime
		}
		return parsed.UTC(), false, nil
	}

	if len(val) != 15 {
		return time.Time{}, false, ErrInvalidDateTime
	}

	loc := time.UTC
	if isSafeIANATZID(tzid) {
		if loaded, err := time.LoadLocation(tzid); err == nil {
			loc = loaded
		}
	}

	parsed, err := time.ParseInLocation("20060102T150405", val, loc)
	if err != nil {
		return time.Time{}, false, ErrInvalidDateTime
	}
	return parsed.UTC(), false, nil
}

// isSafeIANATZID restricts TZID lookups to canonical ASCII IANA zone identifiers, preventing path traversal or OS filesystem probe amplification.
func isSafeIANATZID(tzid string) bool {
	if tzid == "" || len(tzid) > maxIANAZoneNameLen {
		return false
	}
	if tzid[0] == '/' || tzid[len(tzid)-1] == '/' || strings.Contains(tzid, "//") || strings.Contains(tzid, "..") {
		return false
	}
	for i := 0; i < len(tzid); i++ {
		ch := tzid[i]
		isAlphaNum := (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')
		if !isAlphaNum && ch != '/' && ch != '_' && ch != '-' && ch != '+' {
			return false
		}
	}
	return true
}

// parseRFC5545Duration parses ISO 8601 / RFC 5545 §3.3.6 positive durations (e.g. PT45M, PT1H30M, P1DT2H, P1W) with strict overflow and duplicate-unit guards.
func parseRFC5545Duration(rawVal string) (time.Duration, error) {
	s := strings.ToUpper(strings.TrimSpace(rawVal))
	if s == "" || len(s) > maxDurationTextLen {
		return 0, ErrInvalidDuration
	}
	if strings.HasPrefix(s, "-") {
		return 0, ErrInvalidDuration
	}
	s = strings.TrimPrefix(s, "+")
	if !strings.HasPrefix(s, "P") {
		return 0, ErrInvalidDuration
	}
	s = s[1:]
	if s == "" || s == "T" {
		return 0, ErrInvalidDuration
	}

	inTime := false
	numStart := -1
	var total time.Duration
	parsedAnyUnit := false
	var seenW, seenD, seenH, seenM, seenS bool

	for i := 0; i < len(s); i++ {
		ch := s[i]
		if ch == 'T' {
			if inTime || seenW || numStart != -1 || i == len(s)-1 {
				return 0, ErrInvalidDuration
			}
			inTime = true
			continue
		}
		if ch >= '0' && ch <= '9' {
			if numStart == -1 {
				numStart = i
			}
			continue
		}
		if numStart == -1 {
			return 0, ErrInvalidDuration
		}
		n, err := strconv.ParseInt(s[numStart:i], 10, 64)
		if err != nil || n < 0 {
			return 0, ErrInvalidDuration
		}
		numStart = -1

		var unitSize time.Duration
		if !inTime {
			switch ch {
			case 'W':
				if parsedAnyUnit || seenW {
					return 0, ErrInvalidDuration
				}
				seenW = true
				unitSize = 7 * 24 * time.Hour
			case 'D':
				if seenW || seenD {
					return 0, ErrInvalidDuration
				}
				seenD = true
				unitSize = 24 * time.Hour
			default:
				return 0, ErrInvalidDuration
			}
		} else {
			switch ch {
			case 'H':
				if seenH || seenM || seenS {
					return 0, ErrInvalidDuration
				}
				seenH = true
				unitSize = time.Hour
			case 'M':
				if seenM || seenS {
					return 0, ErrInvalidDuration
				}
				seenM = true
				unitSize = time.Minute
			case 'S':
				if seenS {
					return 0, ErrInvalidDuration
				}
				seenS = true
				unitSize = time.Second
			default:
				return 0, ErrInvalidDuration
			}
		}

		maxUnits := int64((maxRFC5545Duration - total) / unitSize)
		if n > maxUnits {
			return 0, ErrInvalidDuration
		}
		total += time.Duration(n) * unitSize
		parsedAnyUnit = true
	}

	if !parsedAnyUnit || numStart != -1 {
		return 0, ErrInvalidDuration
	}
	return total, nil
}
