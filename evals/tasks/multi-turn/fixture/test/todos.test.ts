import { expect, test } from "bun:test";
import { addTodo, completeTodo, createStore, listTodos } from "../src/todos";

test("lists open todos", () => {
  const store = createStore();
  const milk = addTodo(store, "Buy milk");
  addTodo(store, "Walk the dog");
  completeTodo(store, milk.id);

  expect(listTodos(store).map((todo) => todo.title)).toEqual(["Walk the dog"]);
});
