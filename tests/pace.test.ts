import { describe, expect, it } from "vitest";
import { paceStatus } from "../lib/domain/pace";

// June (index 5), with `closed` spent in each of the months before it.
const line = (previsto: number, real: number, closed = 0) => ({
  previsto: Array<number>(12).fill(previsto),
  real: Array.from({ length: 12 }, (_, i) => (i < 5 ? closed : i === 5 ? real : 0)),
});

describe("paceStatus", () => {
  it("is over past Previsto, ahead past the even pace, and ok otherwise", () => {
    expect(paceStatus([line(100, 101)], 5, 0.2)).toBe("over");
    expect(paceStatus([line(100, 31)], 5, 0.2)).toBe("ahead");
    expect(paceStatus([line(100, 30)], 5, 0.2)).toBe("ok");
    expect(paceStatus([line(100, 90)], 5, null)).toBe("ok"); // too early to say
  });

  it("does not call a group ahead for its rent, but does count it when over", () => {
    const rent = line(2000, 2000, 2000);
    expect(paceStatus([rent], 5, 0.2)).toBe("fixed");
    expect(paceStatus([rent, line(200, 10)], 5, 0.2)).toBe("ok");
    expect(paceStatus([rent, line(200, 150)], 5, 0.2)).toBe("ahead");
    expect(paceStatus([rent, line(200, 201)], 5, 0.2)).toBe("over");
  });

  it("says a bill paid once a month is paid or not, never ahead", () => {
    const bill = (real: number, previsto = 100) => ({ ...line(previsto, real), paidOnce: true });
    expect(paceStatus([bill(91)], 5, 0.2)).toBe("paid"); // any amount pays it
    expect(paceStatus([bill(0)], 5, 0.2)).toBe("unpaid");
    expect(paceStatus([bill(101)], 5, 0.2)).toBe("over");
    expect(paceStatus([bill(0, 0)], 5, 0.2)).toBe("fixed"); // nothing due
    expect(paceStatus([bill(100), bill(0)], 5, 0.2)).toBe("unpaid");
    expect(paceStatus([bill(100), line(200, 10)], 5, 0.2)).toBe("ok"); // left out of the group's pace
  });
});
