import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { it } from "node:test";
// @ts-expect-error The daemon client brings it, without its types.
import { WebSocketServer } from "ws";
import { testOutside } from "../test-folder.ts";
import { daemonAddress, followDaemon } from "./daemon-client.ts";
import { followPins } from "./workspace-pins.ts";

const { home, asked } = testOutside(undefined, async () => ({ stdout: '{"listen":"from-the-command"}' }));
const file = path.join(home, "paseo.pid");
const address = async (text: string) => {
  writeFileSync(file, text);
  asked.length = 0;
  return [await daemonAddress(), asked.length];
};

it("the address is the one the running daemon wrote, and no process is started", async () => {
  assert.deepEqual(await address(JSON.stringify({ pid: process.pid, listen: "127.0.0.1:6767" })), ["127.0.0.1:6767", 0]);
});

it("Paseo's command is asked when the file is missing, broken, says no address or is of a daemon that is gone", async () => {
  const gone = 2_147_483_644;
  assert.throws(() => process.kill(gone, 0), { code: "ESRCH" });
  for (const text of ["", "{ broken", "null", "{}", JSON.stringify({ pid: process.pid }), JSON.stringify({ pid: 0, listen: "old" }), JSON.stringify({ pid: gone, listen: "old" })]) {
    assert.deepEqual(await address(text), ["from-the-command", 1], text);
  }
  rmSync(file);
  assert.equal(await daemonAddress(), "from-the-command");
  assert.deepEqual(asked.at(-1), "paseo daemon status --json");
});

/** A daemon that says of itself what it can do, and notes the requests for workspaces. */
async function daemonWith(features: object) {
  const requests: { filter?: object }[] = [];
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise((listening) => server.once("listening", listening));
  server.on("connection", (socket: { on(event: string, heard: (data: unknown) => void): void; send(text: string): void }) => {
    const say = (type: string, payload: object) => socket.send(JSON.stringify({ type: "session", message: { type, payload } }));
    socket.on("message", (data) => {
      const { type, message } = JSON.parse(String(data));
      if (type === "hello") say("status", { status: "server_info", serverId: "srv_test", features: { ownedSubscriptions: true, ...features } });
      if (message?.type !== "fetch_workspaces_request") return;
      requests.push(message);
      say("fetch_workspaces_response", {
        requestId: message.requestId,
        subscriptionId: "sub_test",
        entries: [],
        pageInfo: { nextCursor: null, prevCursor: null, hasMore: false },
      });
    });
  });
  writeFileSync(file, JSON.stringify({ pid: process.pid, listen: `127.0.0.1:${server.address().port}` }));
  return { requests, close: () => server.close() };
}

it("the pins are followed once the daemon is connected, those of background workspaces too", async () => {
  const daemon = await daemonWith({ backgroundWorkspaces: true });
  let stop = () => {};
  await new Promise<void>((started, failed) => {
    stop = followDaemon("test", (client) => followPins(client, () => {}, started), failed);
  });
  stop();
  daemon.close();
  assert.deepEqual(daemon.requests.map(({ filter }) => filter), [{ includeBackground: true }]);
});

it("a daemon that has no background workspaces is given up with the reason", async () => {
  const daemon = await daemonWith({});
  const reason = await new Promise((failed) => followDaemon("test", (client) => followPins(client, () => {}, () => {}), failed));
  daemon.close();
  assert.match(String(reason), /background workspaces/);
  assert.equal(daemon.requests.length, 0);
});
