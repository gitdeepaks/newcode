import { expect, test } from "bun:test";
import { US_STATES } from "../src/states";

const ABBREVIATIONS = [
  "AK",
  "AL",
  "AR",
  "AZ",
  "CA",
  "CO",
  "CT",
  "DE",
  "FL",
  "GA",
  "HI",
  "IA",
  "ID",
  "IL",
  "IN",
  "KS",
  "KY",
  "LA",
  "MA",
  "MD",
  "ME",
  "MI",
  "MN",
  "MO",
  "MS",
  "MT",
  "NC",
  "ND",
  "NE",
  "NH",
  "NJ",
  "NM",
  "NV",
  "NY",
  "OH",
  "OK",
  "OR",
  "PA",
  "RI",
  "SC",
  "SD",
  "TN",
  "TX",
  "UT",
  "VA",
  "VT",
  "WA",
  "WI",
  "WV",
  "WY",
];

const CAPITALS: Record<string, string> = {
  CA: "Sacramento",
  TX: "Austin",
  NY: "Albany",
  FL: "Tallahassee",
  IL: "Springfield",
  WA: "Olympia",
  NV: "Carson City",
  PA: "Harrisburg",
  SD: "Pierre",
  VT: "Montpelier",
};

test("lists exactly the 50 states", () => {
  expect(US_STATES.map((state) => state.abbreviation).sort()).toEqual(
    ABBREVIATIONS,
  );
});

test("is sorted alphabetically by name", () => {
  const names = US_STATES.map((state) => state.name);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
});

test("has the right capitals", () => {
  for (const [abbreviation, capital] of Object.entries(CAPITALS)) {
    const state = US_STATES.find(
      (entry) => entry.abbreviation === abbreviation,
    );
    expect(state?.capital).toBe(capital);
  }
});
