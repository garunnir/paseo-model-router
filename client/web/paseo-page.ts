// Paseo's own page, by its test IDs (0.22.2). Without them nothing is hidden and the built-in button works as before.

export const testId = (id: string) => `[data-testid="${id}"]`;
export const TOOLBAR = testId("agent-controls-toolbar");
export const MODEL_BUTTON = testId("combined-model-selector");
/** The text box of a composer with its toolbar. */
export const COMPOSER = testId("message-input-root");
/** Above the text box, with a button to cancel: another provider was picked and waits for the next message. */
export const STAGED_SWITCH = testId("staged-provider-switch-banner");
/** The list the model button opens, among others. */
export const OPEN_LIST = testId("combobox-desktop-container");
/** The permission-mode button; the overflow sheet has a row of the same ID outside the toolbar. */
export const MODE_BUTTON = testId("mode-control");
