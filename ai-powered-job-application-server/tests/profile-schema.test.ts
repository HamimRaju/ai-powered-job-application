import assert from "node:assert/strict";
import test from "node:test";
import { profileInputSchema } from "../src/contracts/profile";

const minimal = {
  personal: { fullName: "Owner" },
  skills: [],
  experience: [],
  education: [],
  projects: [],
  certifications: [],
  achievements: [],
};

test("accepts a minimal verified profile", () => {
  const result = profileInputSchema.safeParse(minimal);
  assert.equal(result.success, true);
});

test("rejects an invalid email and an unknown key", () => {
  const badEmail = profileInputSchema.safeParse({
    ...minimal,
    personal: { fullName: "Owner", email: "not-an-email" },
  });
  assert.equal(badEmail.success, false);

  const injected = profileInputSchema.safeParse({
    ...minimal,
    userId: "someone-else",
  });
  assert.equal(injected.success, false);
});

test("rejects a current role that also has an end date", () => {
  const result = profileInputSchema.safeParse({
    ...minimal,
    experience: [
      {
        id: "e1",
        title: "Engineer",
        company: "Acme",
        current: true,
        end: "2024-01",
        bullets: [],
      },
    ],
  });
  assert.equal(result.success, false);
});
