"use strict";

const url = require("url");
const webpack = require("webpack");
const WebSocket = require("ws");
const Server = require("../../lib/Server");
const config = require("../fixtures/client-config/webpack.config");
const port = require("../ports-map")["allowed-origins"];

// The check the hot socket runs on a new connection.
const isWebSocketAllowed = (server, headers) =>
  server.checkHeader(headers, "host", true) &&
  server.checkHeader(headers, "origin", server.isSameOrigin(headers)) &&
  server.isOriginAllowed(headers);

/**
 * Open the hot socket with the given headers.
 * @param {{ [key: string]: string }} headers headers of the upgrade request
 * @returns {Promise<Array<{ type: string, data?: any }>>} the messages the
 * server sent before the socket closed
 */
function connect(headers) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    const messages = [];

    ws.on("message", (data) => {
      const message = JSON.parse(data);

      messages.push(message);

      if (message.type === "hot") {
        ws.close();
      }
    });

    ws.on("error", (error) => {
      reject(error);
    });

    ws.on("close", () => {
      resolve(messages);
    });
  });
}

describe("allowed origins", () => {
  describe("isOriginAllowed", () => {
    let compiler;

    beforeEach(() => {
      compiler = webpack(config);
    });

    it("compares the origin with a `Host` that `allowedHosts` lists", () => {
      const server = new Server({ allowedHosts: ["myapp.test"] }, compiler);

      // A page on an IP literal, `localhost` or a name under it, reaching
      // this server through the listed name.
      for (const origin of [
        "http://203.0.113.7",
        "http://10.9.8.7:3000",
        "http://localhost:3000",
        "http://evil.localhost",
      ]) {
        const headers = { host: "myapp.test:8080", origin };

        expect(server.isOriginAllowed(headers)).toBe(false);
        expect(isWebSocketAllowed(server, headers)).toBe(false);
      }

      const ownPage = {
        host: "myapp.test:8080",
        origin: "http://myapp.test:8080",
      };

      expect(server.isOriginAllowed(ownPage)).toBe(true);
      expect(isWebSocketAllowed(server, ownPage)).toBe(true);
    });

    it("keeps out the `localhost` pages the `Origin` header check lets in", () => {
      const server = new Server({ allowedHosts: ["myapp.test"] }, compiler);

      for (const origin of ["http://localhost:3000", "http://evil.localhost"]) {
        const headers = { host: "myapp.test:8080", origin };

        // The `Host` and `Origin` header checks alone let these pages in...
        expect(server.checkHeader(headers, "host", true)).toBe(true);
        expect(
          server.checkHeader(headers, "origin", server.isSameOrigin(headers))
        ).toBe(true);
        // ...comparing the origin with the `Host` keeps them out.
        expect(server.isOriginAllowed(headers)).toBe(false);
      }
    });

    it("lets in the page the server itself serves by default", () => {
      // `allowedHosts` defaults to "auto"
      const server = new Server({ allowedHosts: "auto" }, compiler);

      for (const hostname of ["localhost", "127.0.0.1", "[::1]"]) {
        const headers = {
          host: `${hostname}:8080`,
          origin: `http://${hostname}:8080`,
        };

        expect(server.isOriginAllowed(headers)).toBe(true);
        expect(isWebSocketAllowed(server, headers)).toBe(true);
      }
    });

    it("still allows the origins `allowedHosts` lists", () => {
      const server = new Server({ allowedHosts: [".example.com"] }, compiler);

      for (const origin of [
        "http://app.example.com",
        "https://example.com",
        "http://a.b.example.com:3000",
      ]) {
        const headers = { host: "x.example.com", origin };

        expect(server.isOriginAllowed(headers)).toBe(true);
        expect(isWebSocketAllowed(server, headers)).toBe(true);
      }

      for (const origin of [
        "http://example.com.evil.test",
        "http://evilexample.com",
        "http://localhost:3000",
      ]) {
        const headers = { host: "x.example.com", origin };

        expect(server.isOriginAllowed(headers)).toBe(false);
        expect(isWebSocketAllowed(server, headers)).toBe(false);
      }
    });

    it("treats the loopback names as one origin when `allowedHosts` permits them", () => {
      const server = new Server({ allowedHosts: "auto" }, compiler);

      for (const [host, origin] of [
        ["127.0.0.1:8080", "http://localhost:8080"],
        ["[::1]:8080", "http://localhost:8080"],
        ["localhost:8080", "http://127.0.0.1:3000"],
        ["localhost:8080", "http://[::1]:8080"],
      ]) {
        expect(server.isOriginAllowed({ host, origin })).toBe(true);
      }

      for (const [host, origin] of [
        ["localhost:8080", "http://evil.example.com"],
        ["localhost:8080", "http://evil.localhost:8080"],
        ["127.0.0.1:8080", "http://10.0.0.5:8080"],
      ]) {
        expect(server.isOriginAllowed({ host, origin })).toBe(false);
      }

      const listed = new Server({ allowedHosts: ["127.0.0.1"] }, compiler);

      expect(
        listed.isOriginAllowed({
          host: "localhost:8080",
          origin: "http://[::1]:8080",
        })
      ).toBe(true);

      // An explicit list without any loopback name is honored.
      const unlisted = new Server({ allowedHosts: ["example.com"] }, compiler);

      expect(
        unlisted.isOriginAllowed({
          host: "127.0.0.1:8080",
          origin: "http://localhost:8080",
        })
      ).toBe(false);
    });

    it("takes only a scheme ending in `-extension` for a browser extension", () => {
      const server = new Server({ allowedHosts: "auto" }, compiler);

      for (const origin of [
        "chrome-extension://abcdef",
        "moz-extension://abcdef",
        "safari-web-extension://abcdef",
        "file:///index.html",
      ]) {
        expect(
          server.isOriginAllowed({ host: "localhost:8080", origin })
        ).toBe(true);
      }

      for (const origin of [
        "http://evil-extension:8000",
        "https://evil-extension:8443",
        "http://a.b-extension:80",
      ]) {
        expect(
          server.isOriginAllowed({ host: "localhost:8080", origin })
        ).toBe(false);
      }
    });

    it('allows every origin when `allowedHosts` is "all"', () => {
      const server = new Server({ allowedHosts: "all" }, compiler);

      expect(
        server.isOriginAllowed({
          host: "myapp.test:8080",
          origin: "http://evil.example",
        })
      ).toBe(true);
    });

    it("fails closed on a missing or unparseable `Origin` or `Host`", () => {
      const server = new Server({ allowedHosts: "auto" }, compiler);

      expect(server.isOriginAllowed({ host: "localhost:8080" })).toBe(false);
      expect(server.isOriginAllowed({ origin: "http://localhost:8080" })).toBe(
        false
      );
      expect(
        server.isOriginAllowed({ host: "localhost:8080", origin: "null" })
      ).toBe(false);

      const parse = jest.spyOn(url, "parse").mockImplementation(() => {
        throw new TypeError("Invalid URL");
      });

      try {
        expect(
          server.isOriginAllowed({
            host: "localhost:8080",
            origin: "http://localhost:8080",
          })
        ).toBe(false);
      } finally {
        parse.mockRestore();
      }
    });
  });

  describe("hot socket", () => {
    describe("with a name `allowedHosts` lists", () => {
      let server;

      beforeAll(async () => {
        server = new Server(
          { port, allowedHosts: ["myapp.test"] },
          webpack(config)
        );

        await server.start();
      });

      afterAll(async () => {
        await server.stop();
      });

      for (const origin of [
        "http://localhost:3000",
        "http://evil.localhost",
        "http://203.0.113.7",
      ]) {
        it(`refuses a page at ${origin} reaching it through that name`, async () => {
          const messages = await connect({ host: "myapp.test:8080", origin });

          expect(messages).toEqual([
            { type: "error", data: "Invalid Host/Origin header" },
          ]);
        });
      }

      it("lets in its own page under that name", async () => {
        const messages = await connect({
          host: `myapp.test:${port}`,
          origin: `http://myapp.test:${port}`,
        });
        const types = messages.map((message) => message.type);

        expect(types).toContain("hot");
        expect(types).not.toContain("error");
      });
    });

    describe("by default", () => {
      let server;

      beforeAll(async () => {
        server = new Server({ port }, webpack(config));

        await server.start();
      });

      afterAll(async () => {
        await server.stop();
      });

      it("lets in the page it serves on localhost", async () => {
        const messages = await connect({
          host: `localhost:${port}`,
          origin: `http://localhost:${port}`,
        });
        const types = messages.map((message) => message.type);

        expect(types).toContain("hot");
        expect(types).not.toContain("error");
      });

      it("refuses a page on a name under localhost", async () => {
        const messages = await connect({
          host: `localhost:${port}`,
          origin: "http://evil.localhost",
        });

        expect(messages).toEqual([
          { type: "error", data: "Invalid Host/Origin header" },
        ]);
      });
    });
  });
});
