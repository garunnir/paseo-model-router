// Paseo's own page, by its test IDs (0.22.2). Without them nothing is hidden and the built-in button works as before.

export const testId = (id: string) => `[data-testid="${id}"]`;
export const TOOLBAR = testId("agent-controls-toolbar");
export const MODEL_BUTTON = testId("combined-model-selector");
/** The permission-mode button; the overflow sheet has a row of the same ID outside the toolbar. */
export const MODE_BUTTON = testId("mode-control");
