import { describe, expect, it } from "vitest";
import { DEVICE_PERMISSIONS, API_KEY_PERMISSIONS, OAUTH_PERMISSIONS, PERMISSIONS } from "@/lib/permissions/catalogue";
import { rolePermissions } from "@/lib/permissions/roles";
import { withoutSecrets } from "@/lib/export/restaurant-export";
import { buildZip } from "@/lib/zip";
import { readZip } from "../helpers/zip-reader";

// The export of all of a restaurant's data (S3PR-05).

describe("the ZIP the export is packed in", () => {
  it("holds every file with its name and content, umlauts included", () => {
    const files = {
      "hafen/restaurant.json": '{"name":"Hafenküche"}\n',
      "hafen/gaeste.csv": "﻿Vorname;Nachname\r\nJürgen;Öztürk\r\n",
      "organisation.json": "x".repeat(50_000),
    };
    const zip = buildZip(Object.entries(files).map(([name, content]) => ({ name, content })), new Date("2026-10-12T10:00:00Z"));
    expect(readZip(zip)).toEqual(files);
    // Compressed: the 50 kB of one letter take far less.
    expect(zip.length).toBeLessThan(5_000);
  });

  it("refuses a name that would leave the folder", () => {
    expect(() => buildZip([{ name: "../etc/passwd", content: "" }])).toThrow(/unsafe/);
    expect(() => buildZip([{ name: "/root.txt", content: "" }])).toThrow(/unsafe/);
  });
});

describe("what the export leaves out", () => {
  it("drops every field whose name marks a secret", () => {
    const row = {
      id: "c1",
      cardNumber: "C-1",
      qrToken: "qr-secret",
      appleSerialNumber: "serial",
      appleAuthToken: "apple-secret",
      passwordHash: "$2b$",
      secret: "whsec",
      keyHash: "abc",
      firstName: "Greta",
    };
    expect(withoutSecrets(row)).toEqual({ id: "c1", cardNumber: "C-1", firstName: "Greta" });
  });
});

describe("who may export everything", () => {
  it("is the restaurant owner and the organisation owner, people only", () => {
    expect(PERMISSIONS["settings.export"].access).toBe("read");
    for (const role of ["restaurant_owner", "org_owner"] as const) {
      expect(rolePermissions(role).has("settings.export"), role).toBe(true);
    }
    for (const role of ["manager", "host", "service", "viewer", "accountant", "platform_admin", "platform_support"] as const) {
      expect(rolePermissions(role).has("settings.export"), role).toBe(false);
    }
    expect(DEVICE_PERMISSIONS.has("settings.export")).toBe(false);
    expect(API_KEY_PERMISSIONS.has("settings.export")).toBe(false);
    expect(OAUTH_PERMISSIONS.has("settings.export")).toBe(false);
  });
});
