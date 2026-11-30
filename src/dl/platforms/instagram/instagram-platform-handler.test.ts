import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from "fs";
import os from "os";
import path from "path";
import {
  DownloadError,
  OperationCancelledError,
} from "src/errors/download-error";
import {
  extractInstagramShortcode,
  InstagramPlatformHandler,
  isInstagramShareLink,
  parseInstagramShortcode,
  resolveShareLink,
} from "./instagram-platform-handler";

function createTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lttdl-instagram-"));
  mkdirSync(dir, { recursive: true });
  return dir;
}

describe("extractInstagramShortcode", () => {
  test("extracts shortcode from post links", () => {
    expect(
      extractInstagramShortcode(
        "https://instagram.com/p/abcdef?utm_source=ig_web_copy_link",
      ),
    ).toBe("abcdef");
  });

  test("extracts shortcode from reel links", () => {
    expect(
      extractInstagramShortcode("https://www.instagram.com/reel/abc_DEF-1/"),
    ).toBe("abc_DEF-1");
  });

  test("extracts shortcode from profile-scoped links", () => {
    expect(
      extractInstagramShortcode(
        "https://www.instagram.com/some.user/reel/DfuaVq1sMWT/?igsh=abc",
      ),
    ).toBe("DfuaVq1sMWT");
    expect(
      extractInstagramShortcode(
        "https://www.instagram.com/some_user/p/abc123/",
      ),
    ).toBe("abc123");
  });

  test("extracts shortcode from tv and mobile links", () => {
    expect(extractInstagramShortcode("https://instagram.com/tv/abc123")).toBe(
      "abc123",
    );
    expect(
      extractInstagramShortcode("https://m.instagram.com/reel/abc123/"),
    ).toBe("abc123");
  });

  test("ignores tracking query params", () => {
    expect(
      extractInstagramShortcode(
        "https://www.instagram.com/reel/DfuaVq1sMWT/?cplk=MXg1YTJ5bXR2M3ZrMA==",
      ),
    ).toBe("DfuaVq1sMWT");
  });

  test("rejects unsupported instagram links", () => {
    expect(() =>
      extractInstagramShortcode("https://www.instagram.com/stories/user/123"),
    ).toThrow(new DownloadError("unsupported instagram link"));
    expect(() =>
      extractInstagramShortcode("https://www.instagram.com/some.user/"),
    ).toThrow(new DownloadError("unsupported instagram link"));
  });
});

describe("parseInstagramShortcode", () => {
  test("reads the shortcode from a login-wall redirect", () => {
    expect(
      parseInstagramShortcode(
        "https://www.instagram.com/accounts/login/?next=%2Freel%2FDfuaVq1sMWT%2F%3Figsh%3Dabc",
      ),
    ).toBe("DfuaVq1sMWT");
  });

  test("returns null for non-instagram hosts", () => {
    expect(parseInstagramShortcode("https://example.com/reel/abc/")).toBeNull();
  });
});

describe("resolveShareLink", () => {
  async function withServer(
    handler: (req: Request) => Response,
    run: (base: string) => Promise<void>,
  ) {
    const server = Bun.serve({ port: 0, fetch: handler });
    try {
      await run(`http://localhost:${server.port}`);
    } finally {
      server.stop(true);
    }
  }

  test("follows a redirect to the post url", async () => {
    await withServer(
      () =>
        new Response(null, {
          status: 302,
          headers: {
            location: "https://www.instagram.com/reel/DfuaVq1sMWT/?igsh=abc",
          },
        }),
      async (base) => {
        expect(await resolveShareLink(`${base}/share/BAYubKkIJT`)).toBe(
          "DfuaVq1sMWT",
        );
      },
    );
  });

  test("reads the post from a login-wall redirect", async () => {
    await withServer(
      () =>
        new Response(null, {
          status: 302,
          headers: {
            location:
              "https://www.instagram.com/accounts/login/?next=%2Fp%2Fabc123%2F",
          },
        }),
      async (base) => {
        expect(await resolveShareLink(`${base}/share/x`)).toBe("abc123");
      },
    );
  });

  test("falls back to the canonical link in the html", async () => {
    await withServer(
      (req) =>
        new URL(req.url).pathname === "/share/x"
          ? new Response(null, {
              status: 301,
              headers: { location: "/landing" },
            })
          : new Response(
              '<html><head><link rel="canonical" href="https://www.instagram.com/reel/DfuaVq1sMWT/"></head></html>',
              { headers: { "content-type": "text/html" } },
            ),
      async (base) => {
        expect(await resolveShareLink(`${base}/share/x`)).toBe("DfuaVq1sMWT");
      },
    );
  });

  test("throws when no post can be found", async () => {
    await withServer(
      () => new Response("<html></html>"),
      async (base) => {
        await expect(resolveShareLink(`${base}/share/x`)).rejects.toThrow(
          new DownloadError("could not resolve instagram share link"),
        );
      },
    );
  });

  test("retries with the next user agent when the first lands on a bot wall", async () => {
    const seenUserAgents: (string | null)[] = [];
    await withServer(
      (req) => {
        seenUserAgents.push(req.headers.get("user-agent"));
        // a desktop-browser ua gets a client-rendered shell page with no post
        // data instead of a redirect; the resolver must move on to the next ua
        return req.headers.get("user-agent") === "facebookexternalhit/1.1"
          ? new Response("<html><body>log in to continue</body></html>", {
              headers: { "content-type": "text/html" },
            })
          : new Response(null, {
              status: 302,
              headers: {
                location: "https://www.instagram.com/reel/DfuaVq1sMWT/",
              },
            });
      },
      async (base) => {
        expect(await resolveShareLink(`${base}/share/x`)).toBe("DfuaVq1sMWT");
        expect(seenUserAgents[0]).toBe("facebookexternalhit/1.1");
      },
    );
  });
});

describe("isInstagramShareLink", () => {
  test("detects share links", () => {
    expect(
      isInstagramShareLink("https://www.instagram.com/share/BAYubKkIJT"),
    ).toBe(true);
    expect(
      isInstagramShareLink("https://www.instagram.com/share/reel/BAYubKkIJT/"),
    ).toBe(true);
    expect(
      isInstagramShareLink("https://www.instagram.com/reel/DfuaVq1sMWT/"),
    ).toBe(false);
  });
});

describe("InstagramPlatformHandler", () => {
  test("fails clearly when instaloader is missing", async () => {
    const handler = new InstagramPlatformHandler({
      which: () => null,
      runCommand: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      getImageResolution: async () => ({ width: 1, height: 1 }),
      getVideoMetadata: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download!("https://instagram.com/p/abcdef/"),
    ).rejects.toThrow(new DownloadError("instaloader is not installed"));
  });

  test("downloads a single image post", async () => {
    const tempDir = createTempDir();
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      runCommand: async (_cmd, workdir) => {
        await Bun.write(path.join(workdir, "lttdl_.jpg"), "image");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      getImageResolution: async () => ({ width: 1080, height: 1350 }),
      getVideoMetadata: async () => ({ width: 1, height: 1 }),
    });

    const result = await handler.download!(
      "https://instagram.com/p/abcdef/",
      {},
      { tempDir },
    );

    expect(result.res.contentType).toBe("image");
    if (result.res.contentType === "image") {
      expect(result.res.variants).toHaveLength(1);
      expect(result.res.variants[0]?.[0]?.downloaded).toBe(true);
    }

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads a single video reel", async () => {
    const tempDir = createTempDir();
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      runCommand: async (_cmd, workdir) => {
        await Bun.write(path.join(workdir, "lttdl_.mp4"), "video");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      getImageResolution: async () => ({ width: 1, height: 1 }),
      getVideoMetadata: async () => ({
        width: 1080,
        height: 1920,
        durationSeconds: 12,
      }),
    });

    const result = await handler.download!(
      "https://instagram.com/reel/abcdef/",
      {},
      { tempDir },
    );

    expect(result.res.contentType).toBe("video");
    if (result.res.contentType === "video") {
      expect(result.res.variants[0]?.downloaded).toBe(true);
      if (result.res.variants[0]?.downloaded) {
        expect(result.res.variants[0].payload.durationSeconds).toBe(12);
      }
    }

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("resolves share links before downloading", async () => {
    const tempDir = createTempDir();
    let resolvedUrl: string | null = null;
    let instaloaderTarget: string | undefined;
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      resolveShareLink: async (url) => {
        resolvedUrl = url;
        return "DfuaVq1sMWT";
      },
      runCommand: async (cmd, workdir) => {
        instaloaderTarget = cmd.at(-1);
        await Bun.write(path.join(workdir, "lttdl_.mp4"), "video");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      getImageResolution: async () => ({ width: 1, height: 1 }),
      getVideoMetadata: async () => ({ width: 1080, height: 1920 }),
    });

    const result = await handler.download!(
      "https://www.instagram.com/share/BAYubKkIJT",
      {},
      { tempDir },
    );

    expect(resolvedUrl!).toBe("https://www.instagram.com/share/BAYubKkIJT");
    expect(instaloaderTarget).toBe("-DfuaVq1sMWT");
    expect(result.res.contentType).toBe("video");

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("fails clearly when a share link cannot be resolved", async () => {
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      resolveShareLink: async () => {
        throw new TypeError("fetch failed");
      },
      runCommand: async () => ({ exitCode: 0, stdout: "", stderr: "" }),
      getImageResolution: async () => ({ width: 1, height: 1 }),
      getVideoMetadata: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download!("https://www.instagram.com/share/BAYubKkIJT"),
    ).rejects.toThrow(
      new DownloadError("could not resolve instagram share link"),
    );
  });

  test("turns instaloader metadata failures into a readable error", async () => {
    const tempDir = createTempDir();
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      runCommand: async () => ({
        exitCode: 1,
        stdout: "",
        stderr:
          "-DfuaVq1sMWT: Fetching Post metadata failed.\nErrors or warnings occurred:\n-DfuaVq1sMWT: Fetching Post metadata failed.",
      }),
      getImageResolution: async () => ({ width: 1, height: 1 }),
      getVideoMetadata: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download!(
        "https://www.instagram.com/reel/DfuaVq1sMWT/",
        {},
        { tempDir },
      ),
    ).rejects.toThrow(/rate limited or login required/);

    expect(readdirSync(tempDir)).toEqual([]);
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("downloads a carousel as gallery", async () => {
    const tempDir = createTempDir();
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      runCommand: async (_cmd, workdir) => {
        await Bun.write(path.join(workdir, "lttdl_1.jpg"), "image");
        await Bun.write(path.join(workdir, "lttdl_2.mp4"), "video");
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      getImageResolution: async () => ({ width: 1080, height: 1080 }),
      getVideoMetadata: async () => ({
        width: 1080,
        height: 1350,
        durationSeconds: 8,
      }),
    });

    const result = await handler.download!(
      "https://instagram.com/p/abcdef/",
      {},
      { tempDir },
    );

    expect(result.res.contentType).toBe("gallery");
    if (result.res.contentType === "gallery") {
      expect(result.res.entries).toHaveLength(2);
    }

    result.cleanup();
    rmSync(tempDir, { recursive: true, force: true });
  });

  test("cleans up the workdir when cancelled after files are downloaded", async () => {
    const tempDir = createTempDir();
    const controller = new AbortController();
    const handler = new InstagramPlatformHandler({
      which: () => "/usr/bin/instaloader",
      runCommand: async (_cmd, workdir) => {
        await Bun.write(path.join(workdir, "lttdl_.jpg"), "image");
        controller.abort(new OperationCancelledError("operation cancelled"));
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      getImageResolution: async () => ({ width: 1080, height: 1350 }),
      getVideoMetadata: async () => ({ width: 1, height: 1 }),
    });

    await expect(
      handler.download!(
        "https://instagram.com/p/abcdef/",
        {},
        { tempDir, signal: controller.signal },
      ),
    ).rejects.toThrow("operation cancelled");

    expect(readdirSync(tempDir)).toEqual([]);
    rmSync(tempDir, { recursive: true, force: true });
  });
});
