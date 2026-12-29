// Web only: gradients and glows on top of what is drawn with plain views. Elsewhere the plain views stand alone.

import { Platform, type ViewStyle } from "react-native";

/** `image` = a CSS background image, `shadow` = a CSS box shadow, `blur` = in px. */
export function polish({ image, shadow, blur }: { image?: string; shadow?: string; blur?: number }): ViewStyle {
  if (Platform.OS !== "web") return {};
  return {
    ...(image ? { backgroundImage: image } : {}),
    ...(shadow ? { boxShadow: shadow } : {}),
    ...(blur ? { filter: `blur(${blur}px)` } : {}),
  } as ViewStyle;
}
