/**
 * S3CC-3: Postgres lowers "ΟΔΟΣ" to "οδοσ", while the same word written in
 * small letters ends in a final sigma ("οδος"). Both passed as names of
 * their own, as areas and as tags. The check now folds "ς" into "σ".
 */
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { resetDb } from "../helpers/db";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";

let home: OwnedRestaurant;
let owner: CookieJar;

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
});

describe.each(["/api/admin/areas", "/api/admin/tags"])("names with a final sigma at %s", (path) => {
  const create = (name: string) => request(path, { method: "POST", jar: owner, json: { name } });

  it("refuses the small letters after the capitals, and the other way round", async () => {
    expect((await create("ΟΔΟΣ")).status).toBe(201);
    const small = await create("οδος");
    expect(small.status, small.body).toBe(409);
    expect(small.json<{ code: string }>().code).toBe("NAME_TAKEN");

    expect((await create("λογος")).status).toBe(201);
    expect((await create("ΛΟΓΟΣ")).status).toBe(409);
  });

  it("refuses a rename onto it", async () => {
    const other = (await create("Garten Sigma")).json<{ id: string }>();
    const res = await request(`${path}/${other.id}`, { method: "PUT", jar: owner, json: { name: "Οδος" } });
    expect(res.status, res.body).toBe(409);
  });

  it("still takes a name that differs in more than the sigma", async () => {
    expect((await create("οδοι")).status).toBe(201);
  });
});
