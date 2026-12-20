/**
 * Example texts that "New" starts sequence, state and Gantt diagrams with, so the
 * syntax is visible right away. Each one uses only what the editor draws
 * (no warnings), and the tests check that.
 */
import { DIAGRAM_HEADERS, type DiagramKind } from "./source";

export const SEQUENCE_SAMPLE = `sequenceDiagram
  %% Edit this text, or double-click the diagram to add a participant.
  title Online order
  actor C as Customer
  participant S as Shop
  participant P as Payment

  %% ->> is a call, -->> a reply; + and - start and end an activation.
  C->>+S: Place order
  S->>P: Charge card
  alt Card accepted
    P-->>S: OK
    S-->>C: Confirmation
  else Card declined
    P--xS: Declined
    S-->>C: Please try again
  end
  loop Every day until shipped
    S-)C: Status update
  end
  Note over S,P: Card data stays with Payment
  S-->>-C: Receipt
`;

export const STATE_SAMPLE = `stateDiagram-v2
  %% Edit this text, or double-click the diagram to add a state.
  state "In review" as Review
  state Decision <<choice>>

  %% [*] is the start, or the end when it is the target.
  [*] --> Draft
  Draft --> Review : submit
  Review --> Decision : decide
  Decision --> Published : approved
  Decision --> Draft : revise
  Decision --> Archived : rejected

  state Published {
    [*] --> Live
    Live --> Outdated : new version
    Outdated --> [*]
  }

  Archived : entry / hide from search
  Archived : kept for one year
  Archived --> [*]
  note right of Draft : Only the author sees drafts
`;

export const GANTT_SAMPLE = `gantt
  %% Edit this text, or double-click the chart to add a task.
  title Website relaunch
  dateFormat YYYY-MM-DD
  excludes weekends

  section Plan
  %% Tags, an id, the start and a duration; "after" starts when other tasks end.
  Kick-off        :milestone, kickoff, 2027-01-04, 0d
  Requirements    :done, req, 2027-01-04, 5d
  Design          :active, design, after req, 2w

  section Build
  Frontend        :fe, after design, 3w
  Backend         :crit, be, after design, 15d
  Content         :2027-01-25, 2w

  section Launch
  Testing         :crit, test, after fe be, 1w
  Go live         :milestone, after test, 0d
`;

/** The text a new diagram of each type starts with. */
export const NEW_DIAGRAM_TEXT: Record<DiagramKind, string> = {
  class: `${DIAGRAM_HEADERS.class}\n`,
  sequence: SEQUENCE_SAMPLE,
  state: STATE_SAMPLE,
  gantt: GANTT_SAMPLE,
};
