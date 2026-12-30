import { expect, test } from "vitest";
import cities from "../../config/romanian-cities.json";
import { artistCounty } from "../../src/server/artist-regions";
import { searchSchema } from "../../src/search-schema";
import { regionsIn } from "../../src/regions";

test("the Romanian list covers counties and Bucharest and maps the existing catalogue cities", () => {
  expect(new Set(regionsIn("RO")).size).toBe(42);
  expect(regionsIn("RO")).not.toContain("Cluj-Napoca");
  for (const city of cities) expect(regionsIn("RO")).toContain(artistCounty(city));
  expect(artistCounty("Turda")).toBe("Cluj");
  expect(artistCounty("Timisoara")).toBe("Timiș");
  expect(artistCounty("")).toBeUndefined();
});

test("a region must belong to its country and is distinct from an exact city", () => {
  expect(searchSchema.safeParse({ county: "Cluj" }).success).toBe(true);
  expect(searchSchema.safeParse({ country: "DE", county: "Berlin" }).success).toBe(true);
  expect(searchSchema.safeParse({ country: "RO", county: "Cluj-Napoca" }).success).toBe(false);
  expect(searchSchema.safeParse({ country: "DE", county: "Cluj" }).success).toBe(false);
  expect(searchSchema.safeParse({ country: "ZZ" }).success).toBe(false);
  expect(searchSchema.safeParse({ county: "Cluj", city: "Cluj" }).success).toBe(false);
});
