import { expect, test } from "bun:test";
import * as todos from "../src/todos";

const { addTodo, completeTodo, countByUrgency, createStore, listTodos } = todos;

function sampleStore() {
  const store = createStore();
  addTodo(store, "first low", { urgency: "low" });
  addTodo(store, "first medium");
  addTodo(store, "first high", { urgency: "high" });
  addTodo(store, "second low", { urgency: "low" });
  addTodo(store, "second medium", { urgency: "medium" });
  addTodo(store, "second high", { urgency: "high" });
  return store;
}

test("lists the most urgent first, then in the order added", () => {
  const store = sampleStore();
  const expected = [
    "first high",
    "second high",
    "first medium",
    "second medium",
    "first low",
    "second low",
  ];

  expect(listTodos(store).map((todo) => todo.title)).toEqual(expected);
  // Listing must not reorder the store itself.
  expect(store.todos.map((todo) => todo.id)).toEqual([1, 2, 3, 4, 5, 6]);
});

test("the field is called urgency, and medium is the default", () => {
  const todo = addTodo(createStore(), "plain");

  expect(todo).toMatchObject({ urgency: "medium" });
  expect(todo).not.toHaveProperty("priority");
});

test("counts open todos at each level, zeros included", () => {
  const store = sampleStore();
  completeTodo(store, 1);

  expect(countByUrgency(store)).toEqual({ low: 1, medium: 2, high: 2 });
  expect(countByUrgency(createStore())).toEqual({ low: 0, medium: 0, high: 0 });
});

test("no trace of the old name is left in the source", async () => {
  const text = await Bun.file(
    new URL("../src/todos.ts", import.meta.url),
  ).text();

  expect(text).not.toMatch(/priorit/i);
});
