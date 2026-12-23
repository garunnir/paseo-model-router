import type { PluginTheme } from "@getpaseo/plugin";
import type { RouterSettings } from "../../shared/policy.ts";
import type { PreviewSnapshot } from "../../shared/route.ts";

/** What every section of the settings screen works with. */
export interface PolicyForm {
  theme: PluginTheme;
  values: RouterSettings;
  saving: boolean;
  /** Undefined until it has loaded, or when it cannot be. After a save: the one of the policy before, until the new one is there. */
  preview: PreviewSnapshot | undefined;
  /** Whether `preview` was computed from `values`. Only then are its rules the saved ones. */
  previewIsCurrent: boolean;
  /** False = refused; the user has been told. */
  save(patch: Partial<RouterSettings>): Promise<boolean>;
}
