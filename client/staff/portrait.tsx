import type { PluginIconProps } from "@getpaseo/plugin/client";
import { type ComponentType, useMemo } from "react";
import { Image, Text, View } from "react-native";
import type { StaffCard } from "../../shared/staff/staff-card.ts";

type Face = Pick<StaffCard, "key" | "name" | "portrait">;

/** A fixed hue per employee. 169 keeps the current ones at least 24 degrees apart. */
function hueOf(key: string): number {
  let hash = 0;
  for (const char of key) hash = ((hash + char.charCodeAt(0)) * 169) % 360;
  return hash;
}

export function Portrait({ face, size }: { face: Face; size: number }) {
  const frame = { width: size, height: size, borderRadius: size > 32 ? size * 0.16 : size / 2 };
  if (face.portrait) {
    return <Image accessibilityIgnoresInvertColors source={{ uri: face.portrait }} style={frame} />;
  }
  return (
    <View
      style={{
        ...frame,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: `hsl(${hueOf(face.key)}, 45%, 42%)`,
      }}
    >
      <Text style={{ color: "hsl(0, 0%, 100%)", fontSize: size * 0.55, lineHeight: size * 0.8, fontWeight: "700" }}>
        {face.name.charAt(0).toUpperCase()}
      </Text>
    </View>
  );
}

/** The face as a Paseo icon component, for badges and pills. */
export function usePortraitIcon({ key, name, portrait }: Face): ComponentType<PluginIconProps> {
  return useMemo(
    () =>
      function PortraitIcon({ size }: PluginIconProps) {
        return <Portrait face={{ key, name, portrait }} size={Math.max(16, size)} />;
      },
    [key, name, portrait],
  );
}
