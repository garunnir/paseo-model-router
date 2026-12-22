import type { PluginTheme } from "@getpaseo/plugin";
import type { RouterSettings } from "../../shared/policy.ts";
import type { PreviewSnapshot } from "../../shared/route.ts";

/** What every section of the settings screen works with. */
export interface PolicyForm {
  theme: PluginTheme;
  values: RouterSettings;
  saving: boolean;
  /** Undefined until it has loaded, or when it cannot be. */
  preview: PreviewSnapshot | undefined;
  /** False = refused; the user has been told. */
  save(patch: Partial<RouterSettings>): Promise<boolean>;
}
