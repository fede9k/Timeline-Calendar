package model_test

import (
	"errors"
	"testing"

	"github.com/fede9k/Timeline-Calendar/backend/internal/domain/model"
)

func TestClassifyRFC5545ItemAndHardLockGuard(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name      string
		meta      model.RFC5545ItemMeta
		wantClass model.AnchorClass
		wantErr   error
	}{
		{
			name: "all day event goes to reference header",
			meta: model.RFC5545ItemMeta{
				ComponentType: "VEVENT",
				IsAllDay:      true,
				Transp:        "OPAQUE",
			},
			wantClass: model.AnchorClassReferenceHeader,
			wantErr:   nil,
		},
		{
			name: "transparent event goes to reference header",
			meta: model.RFC5545ItemMeta{
				ComponentType: "VEVENT",
				Transp:        "TRANSPARENT",
			},
			wantClass: model.AnchorClassReferenceHeader,
			wantErr:   nil,
		},
		{
			name: "external attendees force hard locked anchor and block ripple",
			meta: model.RFC5545ItemMeta{
				ComponentType:        "VEVENT",
				Transp:               "OPAQUE",
				HasExternalAttendees: true,
			},
			wantClass: model.AnchorClassHardLockedAnchor,
			wantErr:   model.ErrHardLockedRippleForbidden,
		},
		{
			name: "readonly ics source forces hard locked anchor and blocks ripple",
			meta: model.RFC5545ItemMeta{
				ComponentType:  "VEVENT",
				Transp:         "OPAQUE",
				SourceReadonly: true,
			},
			wantClass: model.AnchorClassHardLockedAnchor,
			wantErr:   model.ErrHardLockedRippleForbidden,
		},
		{
			name: "solo user event becomes soft locked anchor",
			meta: model.RFC5545ItemMeta{
				ComponentType: "VEVENT",
				Transp:        "OPAQUE",
			},
			wantClass: model.AnchorClassSoftLockedAnchor,
			wantErr:   nil,
		},
		{
			name: "vtodo becomes magnetic clip",
			meta: model.RFC5545ItemMeta{
				ComponentType: "VTODO",
			},
			wantClass: model.AnchorClassMagneticClip,
			wantErr:   nil,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := model.ClassifyRFC5545Item(tc.meta)
			if got != tc.wantClass {
				t.Fatalf("ClassifyRFC5545Item() = %q, want %q", got, tc.wantClass)
			}
			err := model.ValidateAutomaticRipple(got)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("ValidateAutomaticRipple(%q) error = %v, want %v", got, err, tc.wantErr)
			}
		})
	}
}
