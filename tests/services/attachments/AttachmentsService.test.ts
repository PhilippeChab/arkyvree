import { beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";

import { db } from "@/server/database/index.ts";
import { BadRequestError, ForbiddenError, NotFoundError } from "@/server/errors/index.ts";
import { Attachments, Blobs } from "@/server/repositories/index.ts";
import { AttachmentsService } from "@/server/services/attachments/index.ts";
import ObjectStorage from "@/server/storage/ObjectStorage.ts";
import { createTestCharacter } from "@/tests/support/dnd3.5/characters.ts";
import { NIL_UUID } from "@/tests/support/seed.ts";
import { fakeStorage } from "@/tests/support/storage.ts";
import { createTestUser } from "@/tests/support/users.ts";

/**
 * Replicates the service's HMAC signing so tests can craft tokens with arbitrary `iat` values (e.g. expired) without
 * exposing internals.
 */
function signTestToken(payload: Record<string, unknown>): string {
  const data = Buffer.from(JSON.stringify(payload, Object.keys(payload).sort())).toString("base64url");
  const sig = createHmac("sha256", process.env.SIGNING_SECRET!).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function uploadParams(
  userId: string,
  overrides?: Partial<{ byteSize: number; contentType: string; filename: string; name: string }>,
) {
  return {
    recordType: "User",
    recordId: userId,
    name: overrides?.name ?? "avatar",
    filename: overrides?.filename ?? "me.png",
    contentType: overrides?.contentType ?? "image/png",
    byteSize: overrides?.byteSize ?? 12345,
  };
}

describe("AttachmentsService", () => {
  let presignCalls: Array<{ contentType: string; key: string }>;
  let stats: Map<string, { etag: string; size: number } | null>;
  let heads: Map<string, Uint8Array | null>;
  let deletedKeys: string[];
  let deleteShouldFail: boolean;

  beforeEach(() => {
    presignCalls = [];
    stats = new Map();
    heads = new Map();
    deletedKeys = [];
    deleteShouldFail = false;
    ObjectStorage.setForTest(
      fakeStorage({
        presignPut(key, opts) {
          presignCalls.push({ key, ...opts });
          return `https://fake.example.com/test-bucket/${key}?sig=fake`;
        },
        publicUrl(key) {
          return `https://fake.example.com/test-bucket/${key}`;
        },
        async deleteObject(key) {
          if (deleteShouldFail) throw new Error("simulated S3 failure");
          deletedKeys.push(key);
        },
        async readHead(key) {
          if (heads.has(key)) return heads.get(key) ?? null;
          return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
        },
        async objectStats(key) {
          if (stats.has(key)) return stats.get(key)!;
          // Default: simulate a successful upload by reporting the blob's recorded byteSize.
          const blob = await db.query.blobsInStorage.findFirst({
            where: (t, { eq }) => eq(t.key, key),
          });
          return blob ? { size: blob.byteSize, etag: "fake-etag" } : null;
        },
      }),
    );
  });

  describe("createDirectUpload", () => {
    test("creates a pending blob (attached_at null) and returns a presigned URL + signed id", async () => {
      const { session } = await createTestUser();

      const { signedId, presignedUrl, headers } = await AttachmentsService.createDirectUpload(
        session,
        uploadParams(session.userId),
      );

      expect(signedId).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(presignedUrl).toContain("https://fake.example.com/test-bucket/blobs/");
      expect(headers["Content-Type"]).toBe("image/png");

      expect(presignCalls).toHaveLength(1);
      expect(presignCalls[0].contentType).toBe("image/png");

      const blob = await Blobs.findOne(db, { key: presignCalls[0].key });
      expect(blob).toBeDefined();
      expect(blob?.filename).toBe("me.png");
      expect(blob?.byteSize).toBe(12345);
      expect(blob?.attachedAt).toBeNull();
    });

    test("rejects when session does not own the target user", async () => {
      const { session: owner } = await createTestUser();
      const { session: other } = await createTestUser();

      await expect(AttachmentsService.createDirectUpload(other, uploadParams(owner.userId))).rejects.toEqual(
        new ForbiddenError("Not authorized to attach to this record"),
      );
    });

    test("rejects unknown record types", async () => {
      const { session } = await createTestUser();
      await expect(
        AttachmentsService.createDirectUpload(session, {
          ...uploadParams(session.userId),
          recordType: "Mystery",
        }),
      ).rejects.toThrow(BadRequestError);
    });

    test("rejects uploads exceeding the per-type maxBytes", async () => {
      const { session } = await createTestUser();
      await expect(
        AttachmentsService.createDirectUpload(session, {
          ...uploadParams(session.userId),
          byteSize: 10 * 1024 * 1024, // 10 MB > 5 MB cap for User
        }),
      ).rejects.toThrow(/exceeds maximum size/);
    });

    test("rejects uploads with disallowed contentType", async () => {
      const { session } = await createTestUser();
      await expect(
        AttachmentsService.createDirectUpload(session, {
          ...uploadParams(session.userId),
          contentType: "application/pdf",
        }),
      ).rejects.toThrow(/not allowed/);
    });

    test("Character: owner can request a direct upload", async () => {
      const { session } = await createTestUser();
      const character = await createTestCharacter(session.userId);

      const result = await AttachmentsService.createDirectUpload(session, {
        recordType: "Character",
        recordId: character.id,
        name: "portrait",
        filename: "char.png",
        contentType: "image/png",
        byteSize: 2048,
      });
      expect(result.signedId).toEqual(expect.any(String));
    });

    test("Character: a stranger is refused as an unknown character is, by its policy", async () => {
      const { session: owner } = await createTestUser();
      const { session: other } = await createTestUser();
      const character = await createTestCharacter(owner.userId);

      await expect(
        AttachmentsService.createDirectUpload(other, {
          recordType: "Character",
          recordId: character.id,
          name: "portrait",
          filename: "char.png",
          contentType: "image/png",
          byteSize: 2048,
        }),
      ).rejects.toEqual(new NotFoundError("Character not found"));
    });

    test("Character: an unknown one is not found", async () => {
      const { session } = await createTestUser();
      await expect(
        AttachmentsService.createDirectUpload(session, {
          recordType: "Character",
          recordId: NIL_UUID,
          name: "portrait",
          filename: "char.png",
          contentType: "image/png",
          byteSize: 2048,
        }),
      ).rejects.toEqual(new NotFoundError("Character not found"));
    });
  });

  describe("attach", () => {
    test("creates an attachment, sets attached_at, returns blob + attachment", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));

      const result = await AttachmentsService.attach(session, direct.signedId);

      const live = await Attachments.findOne(db, {
        recordType: "User",
        recordId: session.userId,
        name: "avatar",
      });
      expect(live).toBeDefined();
      expect(live?.blobId).toBe(result.blob.id);

      const blob = await Blobs.findOne(db, { id: result.blob.id });
      expect(blob?.attachedAt).not.toBeNull();
    });

    test("replaces existing attachment AND archives the displaced blob", async () => {
      const { session } = await createTestUser();

      const first = await AttachmentsService.createDirectUpload(
        session,
        uploadParams(session.userId, { filename: "old.png" }),
      );
      const firstAttach = await AttachmentsService.attach(session, first.signedId);

      const second = await AttachmentsService.createDirectUpload(
        session,
        uploadParams(session.userId, { filename: "new.png" }),
      );
      const replaced = await AttachmentsService.attach(session, second.signedId);

      expect(replaced.attachment.id).not.toBe(firstAttach.attachment.id);
      expect(replaced.blob.filename).toBe("new.png");

      // Old blob is archived (no longer findable through the live filter).
      const oldBlob = await Blobs.findOne(db, { id: firstAttach.blob.id });
      expect(oldBlob).toBeUndefined();

      // New blob is alive.
      const newBlob = await Blobs.findOne(db, { id: replaced.blob.id });
      expect(newBlob).toBeDefined();
    });

    test("rejects attach when no object exists at the expected key", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));

      const key = presignCalls[0].key;
      stats.set(key, null);

      await expect(AttachmentsService.attach(session, direct.signedId)).rejects.toThrow(/Upload not found/);
    });

    test("rejects attach when uploaded size does not match declared byteSize", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(
        session,
        uploadParams(session.userId, { byteSize: 1000 }),
      );

      const key = presignCalls[0].key;
      stats.set(key, { size: 9999, etag: "wrong" });

      await expect(AttachmentsService.attach(session, direct.signedId)).rejects.toThrow(
        /does not match declared byteSize/,
      );
    });

    test("rejects attach and deletes the stored object when uploaded bytes are not an allowed image", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));
      const key = presignCalls[0].key;
      heads.set(key, new TextEncoder().encode("<html><script>alert(1)</script></html>"));

      const failure = await AttachmentsService.attach(session, direct.signedId).catch((error) => error);
      expect(failure).toEqual(new BadRequestError("The upload isn't a PNG, JPEG, WebP or GIF image"));
      expect(deletedKeys).toContain(key);
    });

    test("rejects a tampered signed id", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));
      const [data] = direct.signedId.split(".");
      const tampered = `${data}.AAAA`;

      await expect(AttachmentsService.attach(session, tampered)).rejects.toThrow(BadRequestError);
    });

    test("rejects when caller no longer owns the target", async () => {
      const { session: owner } = await createTestUser();
      const { session: other } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(owner, uploadParams(owner.userId));

      await expect(AttachmentsService.attach(other, direct.signedId)).rejects.toEqual(
        new ForbiddenError("Not authorized to attach to this record"),
      );
    });

    test("rejects an expired signed id", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));
      const blob = await Blobs.findOne(db, { key: presignCalls[0].key });
      const expired = signTestToken({
        blobId: blob!.id,
        recordType: "User",
        recordId: session.userId,
        name: "avatar",
        iat: Date.now() - 25 * 60 * 60 * 1000, // 25h ago
      });

      await expect(AttachmentsService.attach(session, expired)).rejects.toThrow(/expired/);

      // The direct-upload's own (fresh) signedId still works.
      const fresh = await AttachmentsService.attach(session, direct.signedId);
      expect(fresh.attachment).toBeDefined();
    });
  });

  describe("findOne", () => {
    test("returns null when no live attachment exists in the slot", async () => {
      const { session } = await createTestUser();
      const result = await AttachmentsService.getAttachment({
        recordType: "User",
        recordId: session.userId,
        name: "avatar",
      });
      expect(result).toBeNull();
    });

    test("refuses a record type that takes no attachments", async () => {
      await expect(
        AttachmentsService.getAttachment({ recordType: "Campaign", recordId: NIL_UUID, name: "avatar" }),
      ).rejects.toThrow(BadRequestError);
    });

    test("returns attachment + blob + url when one exists", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));
      await AttachmentsService.attach(session, direct.signedId);

      const result = await AttachmentsService.getAttachment({
        recordType: "User",
        recordId: session.userId,
        name: "avatar",
      });
      expect(result).not.toBeNull();
      expect(result!.id).toBeDefined();
      expect(result!.url).toContain("https://fake.example.com");
    });
  });

  describe("detach", () => {
    test("removes attachment + blob row + S3 object when no other attachment references it", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));
      const { attachment, blob } = await AttachmentsService.attach(session, direct.signedId);

      await AttachmentsService.detach(session, attachment.id);

      // S3 object actually deleted.
      expect(deletedKeys).toContain(blob.key);
      // Blob row hard-deleted (FK cascade also wipes attachment rows).
      const blobRow = await Blobs.findOne(db, { id: blob.id });
      expect(blobRow).toBeUndefined();
    });

    test("leaves blob row in place when S3 delete fails — sweep retries via no-live-refs", async () => {
      const { session } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(session, uploadParams(session.userId));
      const { attachment, blob } = await AttachmentsService.attach(session, direct.signedId);

      deleteShouldFail = true;
      await AttachmentsService.detach(session, attachment.id);

      // Attachment row hard-deleted (no live attachment for the slot).
      const live = await Attachments.findOne(db, {
        recordType: "User",
        recordId: session.userId,
        name: "avatar",
      });
      expect(live).toBeUndefined();

      // Blob row stays — sweep will find it via "no live refs" and retry S3.
      const blobRow = await db.query.blobsInStorage.findFirst({
        where: (t, { eq }) => eq(t.id, blob.id),
      });
      expect(blobRow).toBeDefined();
      expect(blobRow?.attachedAt).not.toBeNull();
    });

    test("throws NotFoundError for an unknown attachment id", async () => {
      const { session } = await createTestUser();
      await expect(AttachmentsService.detach(session, NIL_UUID)).rejects.toThrow(NotFoundError);
    });

    test("rejects detach when caller does not own the target", async () => {
      const { session: owner } = await createTestUser();
      const { session: other } = await createTestUser();
      const direct = await AttachmentsService.createDirectUpload(owner, uploadParams(owner.userId));
      const { attachment } = await AttachmentsService.attach(owner, direct.signedId);

      await expect(AttachmentsService.detach(other, attachment.id)).rejects.toEqual(
        new ForbiddenError("Not authorized to attach to this record"),
      );
    });
  });
});
