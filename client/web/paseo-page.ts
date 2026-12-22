// Paseo's own page, by its test IDs (0.22.2). Without them nothing is hidden and the built-in button works as before.

export const testId = (id: string) => `[data-testid="${id}"]`;
export const TOOLBAR = testId("agent-controls-toolbar");
export const MODEL_BUTTON = testId("combined-model-selector");
