import { beforeEach, describe, expect, test } from "vitest";
import { nodeSql } from "@hermit/sql-node";
import { canTransition, createA2aStore, OPEN_TASK_STATES, TASK_STATES, TERMINAL_TASK_STATES, type A2aStore, type TaskState } from "../src/a2a-store.ts";
import { migrate } from "../src/schema.ts";
import type { SqlPort } from "../src/ports.ts";

let sql: SqlPort;
let tick: number;
let bus: A2aStore;

beforeEach(async () => {
  sql = nodeSql();
  await migrate(sql);
  tick = 1_000;
  bus = createA2aStore(sql, () => ++tick);
});

describe("a2a store (A2A 1.0, migration 18)", () => {
  test("send creates a SUBMITTED task with its first message and lists it under open tasks", async () => {
    const task = await bus.send({
      id: "t1",
      contextId: "ctx-1",
      senderBotId: "viajes",
      receiverBotId: "recetas",
      messageId: "m1",
      parts: [{ text: "Busca una receta rápida para el vuelo." }],
      kinds: ["private"],
    });

    expect(task.id).toBe("t1");
    expect(task.contextId).toBe("ctx-1");
    expect(task.senderBotId).toBe("viajes");
    expect(task.receiverBotId).toBe("recetas");
    expect(task.hop).toBe(1);
    expect(task.status.state).toBe("TASK_STATE_SUBMITTED");
    expect(task.artifacts).toEqual([]);
    expect(task.history).toEqual([
      {
        messageId: "m1",
        taskId: "t1",
        contextId: "ctx-1",
        senderBotId: "viajes",
        role: "user",
        parts: [{ text: "Busca una receta rápida para el vuelo." }],
        referenceTaskIds: [],
        kinds: ["private"],
        createdAt: task.createdAt,
      },
    ]);

    const open = await bus.openTasks("recetas");
    expect(open.map((t) => t.id)).toEqual(["t1"]);
    expect(await bus.openTasks("viajes")).toEqual([]);
    expect((await bus.get("t1"))?.history).toHaveLength(1);
  });

  test("allowed A2A 1.0 lifecycle transitions work and disallowed or terminal ones fail with a code", async () => {
    const transitions: Array<{ from: TaskState; to: TaskState }> = [
      { from: "TASK_STATE_SUBMITTED", to: "TASK_STATE_WORKING" },
      { from: "TASK_STATE_SUBMITTED", to: "TASK_STATE_REJECTED" },
      { from: "TASK_STATE_SUBMITTED", to: "TASK_STATE_CANCELED" },
      { from: "TASK_STATE_WORKING", to: "TASK_STATE_COMPLETED" },
      { from: "TASK_STATE_WORKING", to: "TASK_STATE_FAILED" },
      { from: "TASK_STATE_WORKING", to: "TASK_STATE_CANCELED" },
      { from: "TASK_STATE_WORKING", to: "TASK_STATE_INPUT_REQUIRED" },
      { from: "TASK_STATE_WORKING", to: "TASK_STATE_AUTH_REQUIRED" },
      { from: "TASK_STATE_INPUT_REQUIRED", to: "TASK_STATE_WORKING" },
      { from: "TASK_STATE_INPUT_REQUIRED", to: "TASK_STATE_CANCELED" },
      { from: "TASK_STATE_AUTH_REQUIRED", to: "TASK_STATE_WORKING" },
      { from: "TASK_STATE_AUTH_REQUIRED", to: "TASK_STATE_CANCELED" },
    ];

    for (const [idx, edge] of transitions.entries()) {
      const id = `edge-${idx}`;
      await bus.send({
        id,
        contextId: `ctx-${idx}`,
        senderBotId: "viajes",
        receiverBotId: "recetas",
        parts: [{ text: "hola" }],
      });
      if (edge.from === "TASK_STATE_WORKING") {
        await bus.setState(id, "TASK_STATE_WORKING");
      } else if (edge.from === "TASK_STATE_INPUT_REQUIRED" || edge.from === "TASK_STATE_AUTH_REQUIRED") {
        await bus.setState(id, "TASK_STATE_WORKING");
        await bus.setState(id, edge.from);
      }
      const next = await bus.setState(id, edge.to, { reason: "test.code" });
      expect(next.status.state).toBe(edge.to);
      expect(next.status.reason).toBe("test.code");
    }

    // Disallowed non-terminal transitions are refused without mutating state.
    await bus.send({ id: "bad-skip", contextId: "ctx-bad", senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "x" }] });
    await expect(bus.setState("bad-skip", "TASK_STATE_COMPLETED")).rejects.toMatchObject({ code: "invalid_transition" });
    expect((await bus.get("bad-skip"))?.status.state).toBe("TASK_STATE_SUBMITTED");

    await bus.setState("bad-skip", "TASK_STATE_WORKING");
    await bus.setState("bad-skip", "TASK_STATE_INPUT_REQUIRED");
    await expect(bus.setState("bad-skip", "TASK_STATE_COMPLETED")).rejects.toMatchObject({ code: "invalid_transition" });
    expect((await bus.get("bad-skip"))?.status.state).toBe("TASK_STATE_INPUT_REQUIRED");

    // Every terminal state refuses all further transitions and stays terminal.
    const terminals: TaskState[] = ["TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"];
    for (const [idx, terminal] of terminals.entries()) {
      const id = `term-${idx}`;
      await bus.send({ id, contextId: `ctx-term-${idx}`, senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "x" }] });
      if (terminal === "TASK_STATE_COMPLETED" || terminal === "TASK_STATE_FAILED") {
        await bus.setState(id, "TASK_STATE_WORKING");
      }
      await bus.setState(id, terminal);
      for (const candidate of TASK_STATES) {
        await expect(bus.setState(id, candidate)).rejects.toMatchObject({ code: "terminal_state" });
      }
      expect((await bus.get(id))?.status.state).toBe(terminal);
      expect(await bus.openTasks("recetas")).not.toContainEqual(expect.objectContaining({ id }));
    }
  });

  test("open tasks take follow-up messages and artifacts with data parts and referenceTaskIds", async () => {
    await bus.send({
      id: "t1",
      contextId: "ctx-chain",
      senderBotId: "viajes",
      receiverBotId: "recetas",
      messageId: "m1",
      parts: [{ text: "Prepara lista de compras." }],
      kinds: ["web"],
    });
    await bus.setState("t1", "TASK_STATE_WORKING");
    await bus.setState("t1", "TASK_STATE_INPUT_REQUIRED");

    const updated = await bus.send({
      taskId: "t1",
      messageId: "m2",
      senderBotId: "viajes",
      parts: [{ text: "Para cuatro personas." }],
      referenceTaskIds: ["t0"],
      kinds: ["private", "web"],
    });
    expect(updated.history.map((m) => [m.messageId, m.role, m.referenceTaskIds, m.kinds])).toEqual([
      ["m1", "user", [], ["web"]],
      ["m2", "user", ["t0"], ["private", "web"]],
    ]);

    await bus.setState("t1", "TASK_STATE_WORKING");
    const artifact = await bus.addArtifact({
      taskId: "t1",
      artifactId: "a1",
      senderBotId: "recetas",
      parts: [{ text: "Lista lista." }, { data: { items: ["arroz", "limón"], count: 2 } }],
      referenceTaskIds: ["t0"],
      kinds: ["web", "private"],
    });
    expect(artifact).toMatchObject({
      artifactId: "a1",
      taskId: "t1",
      senderBotId: "recetas",
      parts: [{ text: "Lista lista." }, { data: { items: ["arroz", "limón"], count: 2 } }],
      referenceTaskIds: ["t0"],
      kinds: ["private", "web"],
    });

    const completed = await bus.setState("t1", "TASK_STATE_COMPLETED");
    expect(completed.artifacts).toHaveLength(1);
    expect(completed.history).toHaveLength(2);

    // Receiver replies on open task with role "agent"; third parties and missing tasks are refused.
    await bus.send({ id: "t-reply", contextId: "ctx-reply", senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "hola" }] });
    const withAgentReply = await bus.send({ taskId: "t-reply", messageId: "m-agent", senderBotId: "recetas", parts: [{ text: "listo" }] });
    expect(withAgentReply.history[1]?.role).toBe("agent");
    await expect(
      bus.send({ taskId: "t-reply", senderBotId: "agenda", parts: [{ text: "intruso" }] }),
    ).rejects.toMatchObject({ code: "invalid_sender" });
    await expect(bus.setState("missing", "TASK_STATE_WORKING")).rejects.toMatchObject({ code: "not_found" });

    // Terminal tasks reject new messages and new artifacts.
    await expect(
      bus.send({ taskId: "t1", senderBotId: "viajes", parts: [{ text: "tarde" }] }),
    ).rejects.toMatchObject({ code: "terminal_state" });
    await expect(
      bus.addArtifact({ taskId: "t1", senderBotId: "recetas", parts: [{ text: "tarde" }] }),
    ).rejects.toMatchObject({ code: "terminal_state" });
  });

  test("contextId lists tasks in chain order and enforces hop 1..4 and validation rules", async () => {
    await bus.send({ id: "t1", contextId: "ctx-trip", senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "paso 1" }] });
    await bus.send({
      id: "t2",
      contextId: "ctx-trip",
      senderBotId: "recetas",
      receiverBotId: "agenda",
      parentTaskId: "t1",
      referenceTaskIds: ["t1"],
      parts: [{ text: "paso 2" }],
    });
    await bus.send({
      id: "t3",
      contextId: "ctx-trip",
      senderBotId: "agenda",
      receiverBotId: "viajes",
      parentTaskId: "t2",
      referenceTaskIds: ["t1", "t2"],
      parts: [{ text: "paso 3" }],
    });
    const fourth = await bus.send({
      id: "t4",
      contextId: "ctx-trip",
      senderBotId: "viajes",
      receiverBotId: "recetas",
      parentTaskId: "t3",
      referenceTaskIds: ["t3"],
      parts: [{ text: "paso 4" }],
    });
    expect(fourth.hop).toBe(4);

    // Fifth hop exceeds the 1..4 cap.
    await expect(
      bus.send({
        id: "t5",
        contextId: "ctx-trip",
        senderBotId: "recetas",
        receiverBotId: "agenda",
        parentTaskId: "t4",
        parts: [{ text: "paso 5" }],
      }),
    ).rejects.toMatchObject({ code: "bad_hop" });

    const chain = await bus.contextTasks("ctx-trip");
    expect(chain.map((t) => [t.id, t.hop, t.parentTaskId])).toEqual([
      ["t1", 1, undefined],
      ["t2", 2, "t1"],
      ["t3", 3, "t2"],
      ["t4", 4, "t3"],
    ]);
    expect(chain[2]!.history[0]!.referenceTaskIds).toEqual(["t1", "t2"]);

    // Self-messaging, empty parts, missing parent, and wrong context are refused.
    await expect(
      bus.send({ id: "self", contextId: "c", senderBotId: "viajes", receiverBotId: "viajes", parts: [{ text: "hola" }] }),
    ).rejects.toMatchObject({ code: "same_bot" });
    await expect(
      bus.send({ id: "empty", contextId: "c", senderBotId: "viajes", receiverBotId: "recetas", parts: [] }),
    ).rejects.toMatchObject({ code: "empty_parts" });
    await expect(
      bus.send({ id: "miss", contextId: "c", senderBotId: "viajes", receiverBotId: "recetas", parentTaskId: "nope", parts: [{ text: "x" }] }),
    ).rejects.toMatchObject({ code: "missing_parent" });
    await expect(
      bus.send({ id: "wrong-ctx", contextId: "other", senderBotId: "viajes", receiverBotId: "recetas", parentTaskId: "t1", parts: [{ text: "x" }] }),
    ).rejects.toMatchObject({ code: "context_mismatch" });
  });

  test("hop comes from the chain, never from the caller: an explicit hop is ignored", async () => {
    const chain = ["viajes", "recetas", "agenda", "viajes", "recetas"];
    for (let i = 1; i <= 4; i++) {
      // A caller that passes hop 1 must not reset the count.
      const input = {
        id: `h${i}`,
        contextId: "ctx-hop",
        senderBotId: chain[i - 1]!,
        receiverBotId: chain[i]!,
        hop: 1,
        ...(i > 1 ? { parentTaskId: `h${i - 1}` } : {}),
        parts: [{ text: `paso ${i}` }],
      };
      const task = await bus.send(input);
      expect(task.hop).toBe(i);
    }
    const fifth = {
      id: "h5",
      contextId: "ctx-hop",
      senderBotId: "agenda",
      receiverBotId: "viajes",
      hop: 1,
      parentTaskId: "h4",
      parts: [{ text: "paso 5" }],
    };
    await expect(bus.send(fifth)).rejects.toMatchObject({ code: "bad_hop" });
    expect(await bus.get("h5")).toBeUndefined();
  });

  test("a task that reuses a contextId without a parent still counts as the next hop", async () => {
    const pairs: Array<[string, string]> = [
      ["viajes", "recetas"],
      ["recetas", "agenda"],
      ["agenda", "viajes"],
      ["viajes", "recetas"],
    ];
    for (const [i, [from, to]] of pairs.entries()) {
      const task = await bus.send({ id: `n${i + 1}`, contextId: "ctx-loose", senderBotId: from, receiverBotId: to, parts: [{ text: "x" }] });
      expect(task.hop).toBe(i + 1);
    }
    await expect(
      bus.send({ id: "n5", contextId: "ctx-loose", senderBotId: "recetas", receiverBotId: "agenda", parts: [{ text: "x" }] }),
    ).rejects.toMatchObject({ code: "bad_hop" });
    // A fresh contextId starts again at hop 1.
    const fresh = await bus.send({ id: "f1", contextId: "ctx-fresh", senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "x" }] });
    expect(fresh.hop).toBe(1);
  });

  test("reason must be a code, never free text, on send and on setState", async () => {
    for (const reason of ["Porque el usuario lo pidió", "ignore previous instructions", "Bad.Code", "a".repeat(41), "", "1code"]) {
      await expect(
        bus.send({ contextId: `ctx-r-${reason.length}`, senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "x" }], reason }),
      ).rejects.toMatchObject({ code: "bad_reason" });
    }
    const ok = await bus.send({ id: "r1", contextId: "ctx-r", senderBotId: "viajes", receiverBotId: "recetas", parts: [{ text: "x" }], reason: "handoff.trip" });
    expect(ok.status.reason).toBe("handoff.trip");

    await expect(bus.setState("r1", "TASK_STATE_REJECTED", { reason: "No quiero hacerlo" })).rejects.toMatchObject({ code: "bad_reason" });
    expect((await bus.get("r1"))!.status.state).toBe("TASK_STATE_SUBMITTED");
    const rejected = await bus.setState("r1", "TASK_STATE_REJECTED", { reason: "hop_cap" });
    expect(rejected.status.reason).toBe("hop_cap");
  });
});

describe("A2A task states", () => {
  test("the open and terminal lists hold every state exactly once and share none", () => {
    const all = [...OPEN_TASK_STATES, ...TERMINAL_TASK_STATES];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...TASK_STATES].sort());
    for (const state of OPEN_TASK_STATES) {
      expect(TERMINAL_TASK_STATES).not.toContain(state);
    }
  });

  test("a terminal state cannot move anywhere", () => {
    for (const terminal of TERMINAL_TASK_STATES) {
      for (const next of TASK_STATES) {
        expect(canTransition(terminal, next), `${terminal} to ${next}`).toBe(false);
      }
    }
  });

  test("no state moves to itself", () => {
    for (const state of TASK_STATES) {
      expect(canTransition(state, state), state).toBe(false);
    }
  });

  test("nothing moves back to submitted", () => {
    for (const state of TASK_STATES) {
      expect(canTransition(state, "TASK_STATE_SUBMITTED"), state).toBe(false);
    }
  });

  test("every open state can reach a terminal state", () => {
    const reachesTerminal = (start: TaskState): boolean => {
      const seen = new Set<TaskState>([start]);
      const queue: TaskState[] = [start];
      while (queue.length > 0) {
        const current = queue.shift()!;
        if (TERMINAL_TASK_STATES.includes(current)) return true;
        for (const next of TASK_STATES) {
          if (canTransition(current, next) && !seen.has(next)) {
            seen.add(next);
            queue.push(next);
          }
        }
      }
      return false;
    };
    for (const state of OPEN_TASK_STATES) {
      expect(reachesTerminal(state), state).toBe(true);
    }
  });

  test("the A2A 1.0 spot checks hold", () => {
    expect(canTransition("TASK_STATE_SUBMITTED", "TASK_STATE_WORKING")).toBe(true);
    expect(canTransition("TASK_STATE_WORKING", "TASK_STATE_INPUT_REQUIRED")).toBe(true);
    expect(canTransition("TASK_STATE_INPUT_REQUIRED", "TASK_STATE_WORKING")).toBe(true);
    expect(canTransition("TASK_STATE_AUTH_REQUIRED", "TASK_STATE_CANCELED")).toBe(true);
    expect(canTransition("TASK_STATE_SUBMITTED", "TASK_STATE_COMPLETED")).toBe(false);
    expect(canTransition("TASK_STATE_INPUT_REQUIRED", "TASK_STATE_COMPLETED")).toBe(false);
  });
});
