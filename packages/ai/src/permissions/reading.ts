import { statSync } from "node:fs";
import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import { createSecretCheck } from "../sandbox/secret-files";
import type { Place } from "./command-risk";
import type { Permission } from "./evaluate";
import { contains } from "./risk";
import { ASK_BY_RULE, BY_RULE, type PermissionRule } from "./rule";

const SECRET =
  "may hold secrets, and its content will be sent to the model provider";

type Reader = Pick<Place, "root" | "home" | "ownDirs">;

/**
 * Whether a tool may give the model the content of a file. A secret is asked
 * about, and the question names the file itself, not a link to it. Here a
 * deny wins over every other rule, also one after it: what the user keeps
 * back isn't sent because of an earlier or later "allow".
 */
export function evaluateReading(
  rules: readonly PermissionRule[],
  place: Reader,
  named: string,
  {
    mayBeGone = false,
    isChange = false,
  }: {
    /** For a diff, which shows files that were deleted. */
    mayBeGone?: boolean;
    /** Then a link that leads out of the project is asked about as that. */
    isChange?: boolean;
  } = {},
): Permission {
  const file = path.resolve(place.root, named);
  if (!contains(place.root, file) || !isReadable(file, mayBeGone)) {
    // The tool itself says why not.
    return { effect: "allow" };
  }
  const real = realPathOf(file);
  const isSecret = secretCheckFor(place);
  const secret = [real, file].find(isSecret);
  const names = [file, real].map((each) => nameOf(place.root, each));
  const subject = nameOf(place.root, secret ?? file);

  const reading = rules.filter(({ tool }) => tool === "read_file");
  if (reading.some((rule) => denies(rule, names))) {
    return { effect: "deny", text: subject, reason: BY_RULE };
  }
  const rule = reading.findLast(({ effect, match }) =>
    // An allow for a link isn't one for whatever it leads to.
    effect === "allow"
      ? matchesPath(match, subject)
      : names.some((name) => matchesPath(match, name)),
  );
  const leadsOut = !isChange && !contains(place.root, real);
  if (
    rule === undefined
      ? secret === undefined && !leadsOut
      : rule.effect === "allow"
  ) {
    return {
      effect: "allow",
      ...(rule === undefined ? {} : { secrets: [file, real] }),
    };
  }
  return {
    effect: "ask",
    tool: "read_file",
    subject,
    // A yes to another question isn't one to a secret that takes its place.
    ...(secret === undefined ? {} : { secrets: [file, real] }),
    questions: [
      {
        text: subject,
        reason:
          secret !== undefined
            ? SECRET
            : rule === undefined
              ? "is reached by a link that leads out of the project"
              : ASK_BY_RULE,
        canRemember: true,
        ...(secret === undefined ? {} : { needsAnswer: "secret" }),
      },
    ],
  };
}

/**
 * Whether a search may start in a folder. A project can bring a link to one
 * outside it, whose files the user didn't mean to show.
 */
export function evaluateSearch(
  rules: readonly PermissionRule[],
  place: Reader,
  named: string,
): Permission {
  const folder = path.resolve(place.root, named);
  if (
    !contains(place.root, folder) ||
    contains(place.root, realPathOf(folder))
  ) {
    // Outside by its name, the tool itself says why not.
    return { effect: "allow" };
  }
  const subject = nameOf(place.root, folder);
  const reading = rules.filter(({ tool }) => tool === "read_file");
  if (reading.some((rule) => denies(rule, [subject]))) {
    return { effect: "deny", text: subject, reason: BY_RULE };
  }
  const rule = reading.findLast(({ match }) => matchesPath(match, subject));
  if (rule?.effect === "allow") {
    return { effect: "allow" };
  }
  return {
    effect: "ask",
    tool: "read_file",
    subject,
    questions: [
      {
        text: subject,
        reason: "is a link that leads out of the project",
        canRemember: true,
      },
    ],
  };
}

/**
 * Tells a search which files to leave out: it can't ask about each. Those are
 * secrets, also ones that the user allowed `read_file` to read, and what the
 * rules deny or ask about.
 */
export function createSearchFilter(
  rules: readonly PermissionRule[],
  place: Reader,
  {
    neverAsks,
  }: {
    /** Then a rule that asks holds nothing back, as for other tools. */
    neverAsks: boolean;
  },
): (file: string) => boolean {
  const isSecret = secretCheckFor(place);
  const reading = rules.filter(({ tool }) => tool === "read_file");
  return (file) => {
    if (isSecret(file)) {
      return true;
    }
    if (reading.length === 0) {
      return false;
    }
    const name = nameOf(place.root, file);
    return (
      reading.some((rule) => denies(rule, [name])) ||
      (!neverAsks &&
        reading.findLast(({ match }) => matchesPath(match, name))?.effect ===
          "ask")
    );
  };
}

function secretCheckFor({ root, home, ownDirs }: Reader) {
  // Without a home folder, its secrets can't be there either.
  return createSecretCheck({ root, home: home ?? root, ownDirs });
}

function denies(
  { effect, match }: PermissionRule,
  names: readonly string[],
): boolean {
  return effect === "deny" && names.some((name) => matchesPath(match, name));
}

function isReadable(file: string, mayBeGone: boolean): boolean {
  try {
    return !statSync(file).isDirectory();
  } catch {
    return mayBeGone;
  }
}

const nameOf = (root: string, file: string) =>
  path.relative(root, file).split(path.sep).join("/");

const matchesPath = (match: string, name: string) =>
  match === "*" || new Bun.Glob(match).match(name);
