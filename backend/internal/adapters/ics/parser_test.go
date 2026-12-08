package ics_test

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/fede9k/Timeline-Calendar/backend/internal/adapters/ics"
	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
)

func TestParseUnfoldingUnescapingTimezonesAndClassification(t *testing.T) {
	t.Parallel()

	rawFeed := strings.Join([]string{
		"\xef\xbb\xbfBEGIN:VCALENDAR",
		"VERSION:2.0",
		"PRODID:-//Timeline-Calendar//Test//EN",
		"BEGIN:VTIMEZONE",
		"TZID:Europe/Rome",
		"BEGIN:STANDARD",
		"DTSTART:19701025T030000",
		"END:STANDARD",
		"END:VTIMEZONE",
		// 1. Timed event with IANA TZID, folded lines (CRLF + space & tab), quoted param with colon/semicolon, nested VALARM, external attendee.
		"BEGIN:VEVENT",
		"UID:ev-rome-001",
		"SUMMARY:Architecture Sync\\, Phase 1\\; Core",
		"DESCRIPTION:First line\\nSecond",
		" \tline\\NLiteral backslash: \\\\n end",
		"LOCATION:Room 4B\\, Building 2",
		"ORGANIZER;CN=\"Lead: Platform; Core\":mailto:Alice@Example.com",
		"ATTENDEE;CN=\"Alice\":MAILTO:alice@example.com",
		"ATTENDEE;CN=\"Bob: Ops\":mailto:bob@example.com",
		"DTSTART;TZID=Europe/Rome:20260302T100000",
		"DTEND;TZID=Europe/Rome:20260302T113000",
		"RRULE:FREQ=WEEKLY;BYDAY=MO",
		"BEGIN:VALARM",
		"ACTION:DISPLAY",
		"DESCRIPTION:Alarm description must not overwrite event description",
		"DURATION:PT5M",
		"END:VALARM",
		"END:VEVENT",
		// 2. All-day event without DTEND (defaults to 1 day) -> REFERENCE_HEADER.
		"BEGIN:VEVENT",
		"UID:ev-allday-002",
		"SUMMARY:Company Offsite Banner",
		"DTSTART;VALUE=DATE:20260302",
		"END:VEVENT",
		// 3. Timed transparent event with unknown proprietary TZID (falls back to UTC) and DURATION -> REFERENCE_HEADER.
		"BEGIN:VEVENT",
		"UID:ev-transp-003",
		"SUMMARY:Focus Window",
		"TRANSP:TRANSPARENT",
		"ORGANIZER:mailto:solo@example.com",
		"ATTENDEE:MAILTO:SOLO@EXAMPLE.COM",
		"DTSTART;TZID=\"Proprietary Windows Zone XYZ\":20260302T140000",
		"DURATION:PT1H15M",
		"END:VEVENT",
		// 4. Local floating event with attendee and NO organizer -> HasExternalAttendees = true, HARD_LOCKED_ANCHOR.
		"BEGIN:VEVENT",
		"UID:ev-no-org-004",
		"SUMMARY:External Review",
		"ATTENDEE:mailto:guest@example.com",
		"DTSTART:20260302T160000",
		"DTEND:20260302T164500",
		"END:VEVENT",
		// 5. VTODO with DURATION -> MAGNETIC_CLIP.
		"BEGIN:VTODO",
		"UID:todo-005",
		"SUMMARY:Draft Migration Script",
		"DESCRIPTION:Open editor on migration 0002\\nVerify indexes",
		"DURATION:PT45M",
		"END:VTODO",
		"END:VCALENDAR",
	}, "\r\n")

	// Also exercise bare LF folding on a section of the stream.
	rawFeed = strings.Replace(rawFeed, "\r\n \tline", "\n \tline", 1)

	items, err := ics.Parse([]byte(rawFeed))
	if err != nil {
		t.Fatalf("Parse() unexpected error: %v", err)
	}
	if len(items) != 5 {
		t.Fatalf("len(items) = %d, want 5", len(items))
	}

	// Item 0: Europe/Rome in early March is CET (UTC+1), so 10:00..11:30 local -> 09:00..10:30 UTC.
	ev0 := items[0]
	if ev0.UID != "ev-rome-001" {
		t.Fatalf("ev0.UID = %q, want ev-rome-001", ev0.UID)
	}
	if ev0.Summary != "Architecture Sync, Phase 1; Core" {
		t.Fatalf("ev0.Summary = %q", ev0.Summary)
	}
	wantDesc := "First line\nSecond\tline\nLiteral backslash: \\n end"
	if ev0.Description != wantDesc {
		t.Fatalf("ev0.Description = %q, want %q", ev0.Description, wantDesc)
	}
	if ev0.Location != "Room 4B, Building 2" {
		t.Fatalf("ev0.Location = %q", ev0.Location)
	}
	if ev0.RRule != "FREQ=WEEKLY;BYDAY=MO" {
		t.Fatalf("ev0.RRule = %q", ev0.RRule)
	}
	if !ev0.Meta.HasExternalAttendees {
		t.Fatal("ev0 expected HasExternalAttendees = true")
	}
	if !ev0.Meta.SourceReadonly {
		t.Fatal("ev0 expected SourceReadonly = true")
	}
	if ev0.Class != model.AnchorClassHardLockedAnchor {
		t.Fatalf("ev0.Class = %q, want HARD_LOCKED_ANCHOR", ev0.Class)
	}
	wantStart0 := time.Date(2026, 3, 2, 9, 0, 0, 0, time.UTC)
	wantEnd0 := time.Date(2026, 3, 2, 10, 30, 0, 0, time.UTC)
	if !ev0.StartUTC.Equal(wantStart0) || !ev0.EndUTC.Equal(wantEnd0) {
		t.Fatalf("ev0 UTC range = [%s, %s], want [%s, %s]", ev0.StartUTC, ev0.EndUTC, wantStart0, wantEnd0)
	}

	// Item 1: All-day VALUE=DATE -> REFERENCE_HEADER, +24h default end.
	ev1 := items[1]
	if !ev1.Meta.IsAllDay || ev1.Class != model.AnchorClassReferenceHeader {
		t.Fatalf("ev1 allDay=%v class=%q, want true / REFERENCE_HEADER", ev1.Meta.IsAllDay, ev1.Class)
	}
	if ev1.DurationMin != 1440 {
		t.Fatalf("ev1.DurationMin = %d, want 1440", ev1.DurationMin)
	}

	// Item 2: Transparent event + unknown proprietary TZID fallback to UTC + PT1H15M + self-only attendee.
	ev2 := items[2]
	if ev2.Meta.HasExternalAttendees {
		t.Fatal("ev2 self-only attendee matching organizer case-insensitively must have HasExternalAttendees = false")
	}
	if ev2.Meta.Transp != "TRANSPARENT" || ev2.Class != model.AnchorClassReferenceHeader {
		t.Fatalf("ev2 transp=%q class=%q, want TRANSPARENT / REFERENCE_HEADER", ev2.Meta.Transp, ev2.Class)
	}
	wantStart2 := time.Date(2026, 3, 2, 14, 0, 0, 0, time.UTC)
	wantEnd2 := time.Date(2026, 3, 2, 15, 15, 0, 0, time.UTC)
	if !ev2.StartUTC.Equal(wantStart2) || !ev2.EndUTC.Equal(wantEnd2) {
		t.Fatalf("ev2 UTC range = [%s, %s], want [%s, %s]", ev2.StartUTC, ev2.EndUTC, wantStart2, wantEnd2)
	}

	// Item 3: Attendee without organizer -> HasExternalAttendees = true.
	ev3 := items[3]
	if !ev3.Meta.HasExternalAttendees || ev3.Class != model.AnchorClassHardLockedAnchor {
		t.Fatalf("ev3 hasExt=%v class=%q, want true / HARD_LOCKED_ANCHOR", ev3.Meta.HasExternalAttendees, ev3.Class)
	}

	// Item 4: VTODO -> MAGNETIC_CLIP, 45m duration.
	todo := items[4]
	if todo.Class != model.AnchorClassMagneticClip {
		t.Fatalf("todo.Class = %q, want MAGNETIC_CLIP", todo.Class)
	}
	if todo.DurationMin != 45 {
		t.Fatalf("todo.DurationMin = %d, want 45", todo.DurationMin)
	}

	// Verify Parser implements ports.ICSFeedImporter properly.
	parser := ics.NewParser()
	metas, err := parser.ParseReadOnlyFeed(context.Background(), []byte(rawFeed))
	if err != nil || len(metas) != 5 {
		t.Fatalf("ParseReadOnlyFeed() len=%d err=%v, want 5, nil", len(metas), err)
	}
}

func TestParseBoundsAndValidationErrors(t *testing.T) {
	t.Parallel()

	// 1. Payload > 1 MiB -> ErrICSTooLarge.
	oversized := bytes.Repeat([]byte("A"), ics.MaxICSBytes+1)
	if _, err := ics.Parse(oversized); !errors.Is(err, ics.ErrICSTooLarge) {
		t.Fatalf("oversized error = %v, want ErrICSTooLarge", err)
	}

	// 2. > 2000 components -> ErrTooManyComponents.
	var sb strings.Builder
	sb.WriteString("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n")
	for i := 0; i <= ics.MaxComponents; i++ {
		_, _ = fmt.Fprintf(&sb, "BEGIN:VTODO\r\nUID:t-%d\r\nSUMMARY:Item %d\r\nEND:VTODO\r\n", i, i)
	}
	sb.WriteString("END:VCALENDAR\r\n")
	if _, err := ics.Parse([]byte(sb.String())); !errors.Is(err, ics.ErrTooManyComponents) {
		t.Fatalf("2001 components error = %v, want ErrTooManyComponents", err)
	}

	// 3. Missing UID -> ErrMissingUID.
	noUID := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:No UID\r\nDTSTART:20260302T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	if _, err := ics.Parse([]byte(noUID)); !errors.Is(err, ics.ErrMissingUID) {
		t.Fatalf("missing UID error = %v, want ErrMissingUID", err)
	}

	// 4. VEVENT missing DTSTART -> ErrMissingDTStart.
	noStart := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u1\r\nSUMMARY:No Start\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	if _, err := ics.Parse([]byte(noStart)); !errors.Is(err, ics.ErrMissingDTStart) {
		t.Fatalf("missing DTSTART error = %v, want ErrMissingDTStart", err)
	}

	// 5. DTEND before DTSTART -> ErrInvalidTimeRange.
	badRange := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u2\r\nDTSTART:20260302T120000Z\r\nDTEND:20260302T110000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	if _, err := ics.Parse([]byte(badRange)); !errors.Is(err, ics.ErrInvalidTimeRange) {
		t.Fatalf("reversed time range error = %v, want ErrInvalidTimeRange", err)
	}

	// 6. Invalid DURATION -> ErrInvalidDuration.
	badDur := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u3\r\nDTSTART:20260302T120000Z\r\nDURATION:-PT15M\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	if _, err := ics.Parse([]byte(badDur)); !errors.Is(err, ics.ErrInvalidDuration) {
		t.Fatalf("negative duration error = %v, want ErrInvalidDuration", err)
	}

	// 7. Unclosed VCALENDAR -> ErrInvalidCalendar.
	unclosed := "BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:u4\r\nEND:VTODO\r\n"
	if _, err := ics.Parse([]byte(unclosed)); !errors.Is(err, ics.ErrInvalidCalendar) {
		t.Fatalf("unclosed calendar error = %v, want ErrInvalidCalendar", err)
	}

	// 8. Canceled context in ParseItems.
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := ics.NewParser().ParseItems(ctx, []byte("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n")); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled context error = %v, want context.Canceled", err)
	}

	// 9. Signed 64-bit integer overflow & repeated-unit bombs in DURATION must return ErrInvalidDuration (never wrap negative).
	for _, badDuration := range []string{"P20000W", "P30000W30000W", "PT10H10H", "P1W2D"} {
		overflowICS := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u-ov\r\nDTSTART:20260302T120000Z\r\nDURATION:" + badDuration + "\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
		if _, err := ics.Parse([]byte(overflowICS)); !errors.Is(err, ics.ErrInvalidDuration) {
			t.Fatalf("DURATION:%s error = %v, want ErrInvalidDuration", badDuration, err)
		}
	}

	// 10. Path-traversal TZID falls back safely to UTC without error or panic; oversized UID is rejected.
	traversalTZ := "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u-tz\r\nDTSTART;TZID=../../../../etc/passwd:20260302T120000\r\nDTEND:20260302T123000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
	tzItems, err := ics.Parse([]byte(traversalTZ))
	if err != nil || len(tzItems) != 1 || tzItems[0].DurationMin != 30 {
		t.Fatalf("traversal TZID fallback items=%+v err=%v", tzItems, err)
	}

	hugeUID := "BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:" + strings.Repeat("u", 1024) + "\r\nEND:VTODO\r\nEND:VCALENDAR\r\n"
	if _, err := ics.Parse([]byte(hugeUID)); !errors.Is(err, ics.ErrInvalidCalendar) {
		t.Fatalf("oversized UID error = %v, want ErrInvalidCalendar", err)
	}
}
