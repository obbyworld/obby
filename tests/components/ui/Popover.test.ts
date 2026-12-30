import { describe, expect, it } from "vitest";
import {
  placePanel,
  VIEWPORT_MARGIN,
} from "../../../src/components/ui/Popover";

const triggerAt = (top: number) => new DOMRect(100, top, 150, 32);
const place = (top: number) => placePanel(triggerAt(top), 200, "side");

describe("a panel beside its trigger", () => {
  it("starts at the trigger when there is room below", () => {
    const { verticalStyle, maxHeight } = place(50);
    expect(verticalStyle).toEqual({ top: 44 });
    expect(maxHeight).toBe(window.innerHeight - 44 - VIEWPORT_MARGIN);
  });

  it("grows up from the trigger near the bottom, so no item is cut off", () => {
    const top = window.innerHeight - 100;
    const { verticalStyle, maxHeight } = place(top);
    expect(verticalStyle).toEqual({ bottom: 100 - 32 - 6 });
    expect(maxHeight).toBe(top + 32 + 6 - VIEWPORT_MARGIN);
  });
});
