// The launch button of urgent mobilization, drawn with views alone: a console with hazard stripes, four lamps, a steel
// collar, a red dome that goes down and stays down, and a clear lid that is shut while there is nothing to launch.
// Its colours are those of the thing itself, not of the theme.

import { useEffect, useRef } from "react";
import { Animated, Platform, Pressable, View, type ViewStyle } from "react-native";
import { polish } from "../web/polish.ts";

export const LAUNCH_WIDTH = 232;
export const LAUNCH_HEIGHT = 236;

const FACE = { width: 216, height: 138, top: 80 };
const DOME = 96;
/** The face is seen from above at an angle, so what is round on it is flattened. */
const FLAT = 0.74;
const COLLAR_TOP = FACE.top + FACE.height / 2;
const CENTER = LAUNCH_WIDTH / 2;
const UP = -17;
const native = Platform.OS !== "web";

const round = (size: number, backgroundColor: string): ViewStyle => ({ width: size, height: size, borderRadius: size / 2, backgroundColor });
/** A circle on the face, around the point (x, y). */
const onFace = (size: number, color: string, x: number, y: number): ViewStyle => ({
  ...round(size, color), position: "absolute", left: x - size / 2, top: y - size / 2, transform: [{ scaleY: FLAT }],
});
const fill: ViewStyle = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 };

const STRIPE = 13;
const STRIPES = Array.from({ length: 17 }, (_, i) => i);

function HazardStripes() {
  return (
    <View style={{ ...fill, backgroundColor: "#1b1b1d", overflow: "hidden" }}>
      {STRIPES.map((i) => (
        <View
          key={i}
          style={{ position: "absolute", left: i * STRIPE * 2 - 100, top: -70, width: STRIPE, height: 290, backgroundColor: "#f2b90f", transform: [{ rotate: "38deg" }] }}
        />
      ))}
    </View>
  );
}

function Screw({ x, y }: { x: number; y: number }) {
  return (
    <View style={{ ...onFace(9, "#8b9097", x, y), alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "#2a2c30" }}>
      <View style={round(3, "#25272b")} />
    </View>
  );
}

function Lamp({ x, y, lit }: { x: number; y: number; lit: boolean }) {
  return (
    <>
      {lit ? <View style={{ ...onFace(30, "rgba(255, 40, 20, 0.28)", x, y), ...polish({ blur: 4 }) }} /> : null}
      <View style={{ ...onFace(17, "#c9ced4", x, y), ...polish({ shadow: "0 2px 2px rgba(0,0,0,.45)" }) }} />
      <View style={{ ...onFace(12, lit ? "#ff2a16" : "#5b6067", x, y - 1.5), ...polish(lit ? { shadow: "0 0 10px 3px rgba(255,50,25,.85)" } : {}) }} />
      <View style={{ ...onFace(5, lit ? "#ffd9a0" : "#aeb4bb", x - 1.5, y - 3), opacity: 0.9 }} />
    </>
  );
}

/** Stands up behind the console, or lies over the dome. */
function Lid({ shut, active }: { shut: boolean; active: boolean }) {
  const edge = active ? "rgba(255, 176, 164, 0.75)" : "rgba(226, 236, 248, 0.6)";
  const box: ViewStyle = shut
    ? { left: 24, top: 48, width: LAUNCH_WIDTH - 48, height: 150 }
    : { left: 22, top: 0, width: LAUNCH_WIDTH - 44, height: 86 };
  return (
    <View
      pointerEvents="none"
      style={{
        ...box,
        position: "absolute",
        borderRadius: 12,
        borderWidth: 2,
        borderColor: edge,
        overflow: "hidden",
        backgroundColor: active ? "rgba(255, 80, 60, 0.16)" : "rgba(150, 170, 195, 0.2)",
        ...polish({ image: "linear-gradient(155deg, rgba(255,255,255,.34) 0%, rgba(255,255,255,.05) 34%, rgba(255,255,255,0) 60%, rgba(255,255,255,.16) 100%)" }),
      }}
    >
      {/* The thickness of its top side, with the notch to lift it by. */}
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 15, borderBottomWidth: 1.5, borderColor: edge, backgroundColor: "rgba(255, 255, 255, 0.13)" }} />
      <View style={{ position: "absolute", top: 13, left: "32%", right: "32%", height: 7, borderWidth: 1.5, borderTopWidth: 0, borderColor: edge, borderBottomLeftRadius: 5, borderBottomRightRadius: 5 }} />
      <View style={{ position: "absolute", top: -30, left: "20%", width: 16, height: 240, backgroundColor: "rgba(255, 255, 255, 0.1)", transform: [{ rotate: "24deg" }] }} />
      <View style={{ position: "absolute", top: -30, left: "33%", width: 5, height: 240, backgroundColor: "rgba(255, 255, 255, 0.1)", transform: [{ rotate: "24deg" }] }} />
    </View>
  );
}

function Hinge({ x }: { x: number }) {
  const screw = { ...round(4, "#4b4f55") };
  return (
    <View style={{ position: "absolute", left: x - 17, top: FACE.top - 11, width: 34 }}>
      <View style={{ height: 11, borderTopLeftRadius: 3, borderTopRightRadius: 3, backgroundColor: "#a9afb6", flexDirection: "row", alignItems: "center", justifyContent: "space-around" }}>
        <View style={screw} />
        <View style={screw} />
      </View>
      <View style={{ height: 6, marginHorizontal: 3, borderRadius: 3, backgroundColor: "#6d7279", ...polish({ image: "linear-gradient(#c6cbd1, #5b6067)" }) }} />
    </View>
  );
}

function Dome({ active, down }: { active: boolean; down: Animated.Value }) {
  const move = down.interpolate({ inputRange: [0, 1], outputRange: [UP, 0] });
  const left = CENTER - DOME / 2;
  const top = COLLAR_TOP - DOME / 2 - 2;
  const lit = active ? 1 : 0;
  return (
    <>
      {/* The neck, seen while the dome is up. */}
      <View style={{ ...onFace(DOME * 0.84, "#7c0a0c", CENTER, COLLAR_TOP - 2), ...polish({ image: "linear-gradient(90deg, #5c0608, #b3161a 45%, #5c0608)" }) }} />
      <Animated.View style={{ position: "absolute", left, top, width: DOME, height: DOME, transform: [{ translateY: move }, { scaleY: 0.86 }] }}>
        <View style={{ ...round(DOME, "#a30d11"), overflow: "hidden", ...polish({ image: "radial-gradient(circle at 46% 30%, #ff5a4d 0%, #e01b1e 34%, #b50f14 66%, #6d0609 100%)", shadow: "0 7px 10px rgba(0,0,0,.45)" }) }}>
          {/* Shading for where there is no gradient: ever lighter towards the light. */}
          {native ? <View style={{ ...round(DOME * 0.84, "#cb1519"), position: "absolute", left: DOME * 0.07, top: DOME * 0.03 }} /> : null}
          {native ? <View style={{ ...round(DOME * 0.6, "#e32a2b"), position: "absolute", left: DOME * 0.17, top: DOME * 0.07 }} /> : null}
          <View style={{ ...fill, opacity: lit, backgroundColor: "#ff2413", ...polish({ image: "radial-gradient(circle at 50% 58%, #ffc04a 0%, #ff7a1f 26%, #ff2c14 58%, #c20a0c 100%)" }) }} />
          {native ? <View style={{ ...round(DOME * 0.56, "#ff8a2a"), position: "absolute", left: DOME * 0.22, top: DOME * 0.3, opacity: lit }} /> : null}
          <View style={{ position: "absolute", left: "13%", top: "24%", width: 19, height: 27, borderRadius: 9, backgroundColor: "rgba(255, 255, 255, 0.5)", transform: [{ rotate: "28deg" }], ...polish({ blur: 1.5 }) }} />
          <View style={{ position: "absolute", right: "15%", top: "26%", width: 14, height: 22, borderRadius: 7, backgroundColor: "rgba(255, 255, 255, 0.34)", transform: [{ rotate: "-26deg" }], ...polish({ blur: 1.5 }) }} />
          <View style={{ position: "absolute", left: "33%", top: "7%", width: 32, height: 9, borderRadius: 5, backgroundColor: "rgba(255, 255, 255, 0.4)", ...polish({ blur: 1.5 }) }} />
        </View>
      </Animated.View>
    </>
  );
}

/** `active` = launched: the dome stays down and glows. `disabled` = nothing to launch or to stop. */
export function LaunchButton({ active, disabled, label, onPress }: { active: boolean; disabled: boolean; label: string; onPress(): void }) {
  const down = useRef(new Animated.Value(active ? 1 : 0)).current;
  const goTo = (toValue: number) => Animated.timing(down, { toValue, duration: 90, useNativeDriver: native }).start();
  useEffect(() => goTo(active ? 1 : 0), [active]);

  const lampX = [38, LAUNCH_WIDTH - 38];
  const lampY = [FACE.top + 32, FACE.top + FACE.height - 32];
  const screwX = [18, LAUNCH_WIDTH - 18];
  const screwY = [FACE.top + 10, FACE.top + FACE.height - 10];
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: active, disabled }}
      disabled={disabled}
      onPressIn={() => goTo(1)}
      onPressOut={() => goTo(active ? 1 : 0)}
      onPress={onPress}
      style={{ width: LAUNCH_WIDTH, height: LAUNCH_HEIGHT }}
    >
      {disabled && !active ? null : <Lid shut={false} active={active} />}
      {/* The front of the box, below its face. */}
      <View
        style={{
          position: "absolute", left: 8, top: FACE.top + 14, width: FACE.width, height: FACE.height + 4, borderRadius: 13, backgroundColor: "#33363b", borderWidth: 1, borderColor: "#17181b",
          ...polish({ image: "linear-gradient(#565a61 80%, #3c4046 88%, #1f2125 100%)", shadow: active ? "0 0 34px 8px rgba(255,45,20,.5), 0 10px 16px rgba(0,0,0,.4)" : "0 10px 16px rgba(0,0,0,.4)" }),
        }}
      />
      <Screw x={26} y={FACE.top + FACE.height + 9} />
      <Screw x={LAUNCH_WIDTH - 26} y={FACE.top + FACE.height + 9} />
      <View style={{ position: "absolute", left: 8, top: FACE.top, width: FACE.width, height: FACE.height, borderRadius: 13, overflow: "hidden", borderWidth: 2, borderColor: "#6b7077" }}>
        <HazardStripes />
        <View
          style={{
            position: "absolute", left: 17, right: 17, top: 17, bottom: 17, borderRadius: 8, borderWidth: 1.5, borderColor: "#2b2d31", backgroundColor: "#8d9299",
            ...polish({ image: "repeating-linear-gradient(90deg, rgba(255,255,255,.07) 0 1px, rgba(0,0,0,.05) 1px 3px), linear-gradient(120deg, #7d8289, #b9bec4 45%, #7a7f86)" }),
          }}
        />
        {active ? <View style={{ ...fill, backgroundColor: "rgba(255, 40, 15, 0.16)" }} /> : null}
      </View>
      {screwX.map((x) => screwY.map((y) => <Screw key={`${x},${y}`} x={x} y={y} />))}
      {lampX.map((x) => lampY.map((y) => <Lamp key={`${x},${y}`} x={x} y={y} lit={active} />))}
      <Hinge x={62} />
      <Hinge x={LAUNCH_WIDTH - 62} />
      <View style={{ ...onFace(DOME + 32, "#aab0b7", CENTER, COLLAR_TOP), ...polish({ image: "linear-gradient(135deg, #f1f4f7, #8b9198 38%, #d9dde2 60%, #70757c)", shadow: "0 4px 6px rgba(0,0,0,.5)" }) }} />
      <View style={{ ...onFace(DOME + 14, "#757b82", CENTER, COLLAR_TOP), ...polish({ image: "linear-gradient(315deg, #eef1f4, #7b8188 50%, #c2c7cd)" }) }} />
      <View style={onFace(DOME + 4, active ? "#5c0a06" : "#17181a", CENTER, COLLAR_TOP)} />
      <Dome active={active} down={down} />
      {disabled && !active ? <Lid shut active={false} /> : null}
    </Pressable>
  );
}
