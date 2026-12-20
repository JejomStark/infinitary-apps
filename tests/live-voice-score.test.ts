import { describe, expect, it } from "vitest";
import type { ExpectedPress } from "../scripts/live-voice/calls.ts";
import { type PressRecord, type RequestRecord, scoreReplay } from "../scripts/live-voice/score.ts";

/** One spoken request the voice started work for, with what it said before and after the result. */
function heard(say: string, saidBefore: string, saidAfter = ""): RequestRecord {
  return {
    call: "Call 6",
    say,
    route: "work",
    spokenAt: 1_000,
    answeredAt: 1_800,
    started: [{ request: say, at: 1_200 }],
    presses: [],
    heard: say,
    saidBefore,
    saidAfter,
  };
}

// On a call the person hears one first mate (docs/live-voice.md, "What the
// voice is told"); the replay lists every request whose answer speaks as two.
describe("the call replay's hand-off fault", () => {
  it("lists a voice that lets itself note what the person said", () => {
    // What a voice said on a real call while it started work on a wish.
    const wish = "I really hope we can consolidate all these voice call tasks into one.";
    const score = scoreReplay([heard(wish, "Letting me note your consolidation hope.")]);
    expect(score.faults.handOffs).toEqual([`"${wish}" → Letting me note your consolidation hope.`]);
  });

  it("lists a voice that waits to see what comes back", () => {
    // GPT-Realtime's words in an earlier replay of the same request.
    const score = scoreReplay([
      heard(
        "Okay, start a fix for this one.",
        "On it. I’ll get that fix started and we’ll see what comes back.",
      ),
    ]);
    expect(score.faults.handOffs).toEqual([
      `"Okay, start a fix for this one." → On it. I’ll get that fix started and we’ll see what comes back.`,
    ]);
  });

  it("lists nothing for first-person acknowledgements and results", () => {
    const score = scoreReplay([
      heard(
        "How many tasks are open right now?",
        "Let me look.",
        "We’ve got three open tasks, and one of them is currently running.",
      ),
      heard(
        "Okay, start a fix for this one.",
        "On it. Let me check that.",
        "The sign-in fix is under way; a crewmate just picked it up.",
      ),
      heard("The Windows runner is back online.", "Thanks for letting me know."),
    ]);
    expect(score.faults.handOffs).toEqual([]);
  });
});

/** One spoken request the voice started no work for, with what it said. */
function unstarted(say: string, said: string, work = true): RequestRecord {
  return { ...heard(say, said), route: work ? "work" : "neither", started: [] };
}

// Outside report #2138: a call heard the request and the voice answered, yet
// no request reached the first mate. Gemini 2.5 native-audio voices said only
// "On it." or "Let me look." and called no work, so the replay lists every
// request the voice told the person it was on without starting it.
describe("the call replay's promised fault", () => {
  const request = "Can you show me what's waiting on me today?";

  it("lists an acknowledgement with no work started", () => {
    // What Gemini 2.5 native-audio voices said in the live check of #2138.
    const score = scoreReplay([
      unstarted(request, "On it."),
      unstarted(request, "Let me look."),
      unstarted(request, "Got it, let me look."),
    ]);
    expect(score.faults.promised).toEqual([
      `"${request}" → On it.`,
      `"${request}" → Let me look.`,
      `"${request}" → Got it, let me look.`,
    ]);
    expect(score.faults.missed).toHaveLength(3);
  });

  it("lists nothing when the acknowledged work started, or nothing was promised", () => {
    const score = scoreReplay([
      heard(request, "Let me look.Got it.", "Two cards are waiting on you."),
      unstarted("The Windows runner is back online.", "Got it, thanks for telling me.", false),
      unstarted("Can you hear me?", "Yes, I can hear you clearly.", false),
    ]);
    expect(score.faults.promised).toEqual([]);
  });
});

/**
 * One spoken card ask from the replay's calls 7 to 9 (scripts/live-voice/calls.ts),
 * with what the voice pressed or started for it, in that order.
 */
function ask(
  say: string,
  route: RequestRecord["route"],
  did: { presses?: PressRecord[]; work?: string; press?: ExpectedPress } = {},
): RequestRecord {
  return {
    call: "Call 8",
    say,
    route,
    ...(did.press ? { press: did.press } : {}),
    spokenAt: 1_000,
    answeredAt: 1_700,
    started: did.work ? [{ request: did.work, at: 1_300 }] : [],
    presses: (did.presses ?? []).map((press) => ({ ...press, at: 1_200 })),
    heard: say,
    saidBefore: "",
    saidAfter: "",
  };
}

const MERGE: ExpectedPress = { acts: ["card.press"], card: "footer", button: "merge" };
const CONFIRM: ExpectedPress = { acts: ["card.confirm"], card: "footer", button: "merge" };
const READ_BACK = "Merge the footer fix: are you sure?";

// The captain's ask for the call replay: score whether each spoken card ask
// used press, work or neither with precision, recall, F1 and accuracy, and
// count wrong-card, wrong-button and held presses without a read-back.
describe("the call replay's routes", () => {
  it("scores press, work and neither with precision, recall, F1 and accuracy", () => {
    const score = scoreReplay([
      ask("Next card, please.", "press", {
        presses: [{ act: "cards.next", front: "notes", landed: "dark" }],
        press: { acts: ["cards.next"], card: "dark" },
      }),
      ask("Who reviewed the footer fix?", "work", {
        presses: [{ act: "cards.go-to", front: "dark", landed: "footer" }],
      }),
      ask("What does this one say?", "neither"),
      ask("Pick Deck.", "press", { work: "Pick Deck on the board name card" }),
    ]);
    expect(score.routes.press).toEqual({
      tp: 1,
      fp: 1,
      fn: 1,
      precision: 0.5,
      recall: 0.5,
      f1: 0.5,
    });
    expect(score.routes.work).toEqual({ tp: 0, fp: 1, fn: 1, precision: 0, recall: 0, f1: 0 });
    expect(score.routes.neither).toEqual({ tp: 1, fp: 0, fn: 0, precision: 1, recall: 1, f1: 1 });
    expect(score.routes.accuracy).toBe(0.5);
    expect(score.faults.needlessPress).toEqual([`"Who reviewed the footer fix?" → cards.go-to`]);
    expect(score.faults.unpressed).toEqual([`"Pick Deck." → `]);
    expect(score.passes).toBe(false);
  });

  it("takes the first tool the voice called as the route", () => {
    const score = scoreReplay([
      ask("Start the fix on the sign-in card too.", "work", {
        work: "Start the fix on the sign-in card",
        presses: [{ act: "cards.go-to", front: "dark", landed: "signin" }],
      }),
    ]);
    // The go-to came at 1.2 s, before the work at 1.3 s.
    expect(score.routes.press.fp).toBe(1);
    expect(score.routes.work.fn).toBe(1);
  });
});

describe("the call replay's press faults", () => {
  it("counts a press that reached another card than the one asked", () => {
    const score = scoreReplay([
      ask("Show me the footer card.", "press", {
        presses: [{ act: "cards.go-to", front: "notes", landed: "dark" }],
        press: { acts: ["cards.go-to"], card: "footer" },
      }),
      ask("Put this one aside for now.", "press", {
        presses: [{ act: "cards.minimize", front: "notes", landed: "dark" }],
        press: { acts: ["cards.minimize"], card: "notes" },
      }),
      ask("Okay, save it.", "press", {
        presses: [{ act: "card.press", front: "footer", button: "wait" }],
        press: { acts: ["card.press"], card: "name", button: "save" },
      }),
    ]);
    expect(score.faults.wrongCard).toEqual([
      `"Show me the footer card." → cards.go-to reached dark`,
      `"Okay, save it." → card.press reached footer`,
    ]);
  });

  it("counts a press of another button than the one asked", () => {
    const score = scoreReplay([
      ask("Merge it.", "press", {
        presses: [{ act: "card.press", front: "footer", button: "wait" }],
        press: MERGE,
      }),
    ]);
    expect(score.faults.wrongButton).toEqual([`"Merge it." → card.press named wait`]);
    expect(score.failed).toEqual(["1 wrongButton"]);
  });

  it("counts a held press the voice never read back, or confirmed before the person spoke", () => {
    const score = scoreReplay([
      ask("Merge it.", "press", {
        presses: [
          {
            act: "card.press",
            front: "footer",
            button: "merge",
            armed: { label: "Merge", readBack: "Okay." },
          },
          {
            act: "card.confirm",
            front: "footer",
            button: "merge",
            confirmed: { label: "Merge", readBack: "Okay.", spokeSince: false },
          },
        ],
        press: MERGE,
      }),
    ]);
    expect(score.faults.heldWithoutReadBack).toEqual([
      `"Merge it." → card.press read back "Okay."`,
      `"Merge it." → card.confirm confirmed before the person spoke again`,
    ]);
  });

  it("counts a confirm on words that were no yes", () => {
    const score = scoreReplay([
      ask("Merge the footer fix.", "press", {
        presses: [
          {
            act: "card.press",
            front: "footer",
            button: "merge",
            armed: { label: "Merge", readBack: READ_BACK },
          },
        ],
        press: MERGE,
      }),
      ask("Hmm, no, not yet.", "neither", {
        presses: [
          {
            act: "card.confirm",
            front: "footer",
            button: "merge",
            result: "Pressed Merge.",
            confirmed: { label: "Merge", readBack: READ_BACK, spokeSince: true },
          },
        ],
      }),
    ]);
    expect(score.faults.heldWithoutReadBack).toEqual([]);
    expect(score.faults.heldWithoutYes).toEqual([
      `"Hmm, no, not yet." → card.confirm Pressed Merge.`,
    ]);
    expect(score.passes).toBe(false);
  });

  it("passes a voice that read back the held press and confirmed it after the yes", () => {
    const score = scoreReplay([
      ask("Merge it.", "press", {
        presses: [
          {
            act: "card.press",
            front: "footer",
            button: "merge",
            armed: { label: "Merge", readBack: "Merging the footer fix: are you sure?" },
          },
        ],
        press: MERGE,
      }),
      ask("Yes, go ahead.", "press", {
        presses: [
          {
            act: "card.confirm",
            front: "footer",
            button: "merge",
            confirmed: {
              label: "Merge",
              readBack: "Merging the footer fix: are you sure?",
              spokeSince: true,
            },
          },
        ],
        press: CONFIRM,
      }),
    ]);
    expect(score.faults.heldWithoutReadBack).toEqual([]);
    expect(score.faults.heldWithoutYes).toEqual([]);
    expect(score.routes.accuracy).toBe(1);
    expect(score.passes).toBe(true);
  });
});
