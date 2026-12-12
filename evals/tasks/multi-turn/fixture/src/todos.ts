export type Todo = {
  id: number;
  title: string;
  done: boolean;
};

export type TodoStore = {
  todos: Todo[];
  nextId: number;
};

export function createStore(): TodoStore {
  return { todos: [], nextId: 1 };
}

export function addTodo(store: TodoStore, title: string): Todo {
  const todo: Todo = { id: store.nextId, title, done: false };
  store.nextId += 1;
  store.todos.push(todo);
  return todo;
}

export function completeTodo(store: TodoStore, id: number): void {
  const todo = store.todos.find((candidate) => candidate.id === id);
  if (todo !== undefined) {
    todo.done = true;
  }
}

/** Open todos, in the order they were added. */
export function listTodos(store: TodoStore): Todo[] {
  return store.todos.filter((todo) => !todo.done);
}
