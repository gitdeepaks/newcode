export const URGENCIES = ["high", "medium", "low"] as const;
export type Urgency = (typeof URGENCIES)[number];

export type Todo = {
  id: number;
  title: string;
  done: boolean;
  urgency: Urgency;
};

export type TodoStore = {
  todos: Todo[];
  nextId: number;
};

export function createStore(): TodoStore {
  return { todos: [], nextId: 1 };
}

export function addTodo(
  store: TodoStore,
  title: string,
  { urgency = "medium" }: { urgency?: Urgency } = {},
): Todo {
  const todo: Todo = { id: store.nextId, title, done: false, urgency };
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

/** Open todos, most urgent first, then in the order they were added. */
export function listTodos(store: TodoStore): Todo[] {
  return store.todos
    .filter((todo) => !todo.done)
    .sort(
      (a, b) => URGENCIES.indexOf(a.urgency) - URGENCIES.indexOf(b.urgency),
    );
}

export function countByUrgency(store: TodoStore): Record<Urgency, number> {
  const counts: Record<Urgency, number> = { low: 0, medium: 0, high: 0 };
  for (const todo of listTodos(store)) {
    counts[todo.urgency] += 1;
  }
  return counts;
}
