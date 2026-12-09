import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "../src/app/App";
import { applySessionAction, createTimelineSession } from "../src/domain/sessionFsm";

describe("App Surface Isolation (PLANNING Modalità Montaggio vs EXECUTING Modalità Esecuzione)", () => {
  it("exposes proportional Canvas, Annulla/Ripeti, Media Pool, Zero-Modal .ics controls, and non-punitive Overflow Pool in Edit Mode", () => {
    const html = renderToStaticMarkup(<App />);

    expect(html).toContain("<canvas");
    expect(html).toContain("Annulla");
    expect(html).toContain("Ripeti");
    expect(html).toContain("Importa File .ics");
    expect(html).toContain("Carica Feed .ics Demo");
    expect(html).toContain("Cassetto Media Pool (Non Montati)");
    expect(html).toContain("Cassetto Fine Giornata / Settimana");
    expect(html).toContain("Settimana Continua (7g)");
    expect(html).toContain("3 Giorni Continui");
    expect(html).toContain("Desktop Orizzontale NLE");
    expect(html).toContain("Mobile Verticale 1-Pollice");
  });

  it("hides timeline Canvas and all editing/pool/import/zoom controls in Play Mode (EXECUTING)", () => {
    const base = createTimelineSession({
      dayInPointMin: 540,
      dayOutPointMin: 1140,
      playheadMin: 540,
      anchors: [],
      storyline: [
        {
          id: "focus-1",
          title: "Verifica AEAD Dual-Layer",
          firstFrame: "Apri envelope.go SealRecord()",
          targetDurationMin: 45,
          minViableSliceMin: 15,
          splitPolicy: "AUTO_SPLIT",
        },
      ],
    });
    const executingState = applySessionAction(base, { type: "ENTER_PLAY_MODE" });
    const html = renderToStaticMarkup(<App initialState={executingState} />);

    // Strictly isolated Play Mode surface in Italian
    expect(html).toContain("MODALITÀ ESECUZIONE");
    expect(html).toContain("Verifica AEAD Dual-Layer");
    expect(html).toContain("Apri envelope.go SealRecord()");
    expect(html).toContain("Primo Frame (Azione Fisica Immediata)");
    expect(html).toContain("Avanzamento Spaziale Silenzioso");
    expect(html).toContain("Annulla");
    expect(html).toContain("Torna al Montaggio");
    expect(html).toContain("+15m Spingi (Ripple)");
    expect(html).toContain("Completato Prima (Recupera)");
    expect(html).toContain("Micro-Taglio 5m");

    // Zero timeline / editing / import / pool / zoom clutter
    expect(html).not.toContain("<canvas");
    expect(html).not.toContain("Settimana Continua (7g)");
    expect(html).not.toContain("Cassetto Media Pool");
    expect(html).not.toContain("Cassetto Fine Giornata");
    expect(html).not.toContain("Importa File .ics");
    expect(html).not.toContain("Carica Feed .ics Demo");
    expect(html).not.toContain("Desktop Orizzontale NLE");
    expect(html).not.toContain("Mobile Verticale 1-Pollice");
  });
});
