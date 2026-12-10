import { useState } from "react";
import { Icon } from "./Icon";

export interface AttendeeChipFieldProps {
  readonly attendees: readonly string[];
  readonly onChange: (next: readonly string[]) => void;
}

export function AttendeeChipField({ attendees, onChange }: AttendeeChipFieldProps) {
  const [draft, setDraft] = useState("");

  const commitTokens = (raw: string): void => {
    const tokens = raw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (tokens.length === 0) return;
    const lowerSeen = new Set(attendees.map((a) => a.toLowerCase()));
    const next = [...attendees];
    for (const tok of tokens) {
      if (!lowerSeen.has(tok.toLowerCase())) {
        lowerSeen.add(tok.toLowerCase());
        next.push(tok);
      }
    }
    onChange(next);
    setDraft("");
  };

  return (
    <div className="nle-chip-box">
      {attendees.map((email) => (
        <span key={email} className="nle-chip">
          <span className="nle-chip-text">{email}</span>
          <button
            type="button"
            className="nle-chip-remove"
            onClick={() => onChange(attendees.filter((a) => a !== email))}
            title={`Rimuovi ${email}`}
            aria-label={`Rimuovi ${email}`}
          >
            <Icon name="close" size={12} />
          </button>
        </span>
      ))}
      <input
        type="text"
        inputMode="email"
        className="nle-chip-input"
        value={draft}
        placeholder={attendees.length === 0 ? "Aggiungi email e premi Invio..." : "Aggiungi..."}
        aria-label="Aggiungi invitato"
        onChange={(e) => {
          const val = e.target.value;
          if (val.includes(",")) {
            commitTokens(val);
          } else {
            setDraft(val);
          }
        }}
        onBlur={() => commitTokens(draft)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitTokens(draft);
          } else if (e.key === "Escape" && draft.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            setDraft("");
          } else if (e.key === "Backspace" && draft.length === 0 && attendees.length > 0) {
            onChange(attendees.slice(0, -1));
          }
        }}
      />
    </div>
  );
}
