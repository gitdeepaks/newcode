import path from "node:path";
import { realPathOf } from "../checkpoints/tool-files";
import {
  assessCode,
  assessCodeInput,
  assessCodeText,
  assessEval,
  assessScriptFile,
  assessSource,
  isStdin,
} from "./code-commands";
import { assessGit } from "./git-command";
import {
  type Args,
  has,
  hasExactly,
  type Options,
  parseOptions,
  putUnknown,
  valuesOf,
} from "./options";
import type { ShellWord } from "./read-shell";
import {
  type Assess,
  ask,
  askOutside,
  assessChangedFile,
  assessWrites,
  type Context,
  contains,
  deny,
  isFolder,
  pathsOf,
  type Risk,
  UNKNOWN,
  worst,
} from "./risk";
import { isSet, textsOf } from "./variables";

const DATABASE = "can change a database";
const ONLINE = "changes something outside this machine";
const SYSTEM = "changes this computer, not just the project";
const REMOTE = "connects to another machine";
const PUBLISHES = "publishes a package";
const DELETES = "deletes files";

const always =
  (risk: Risk): Assess =>
  () =>
    risk;

const firstOperand = (args: Args) => parseOptions(args).operands[0]?.text ?? "";

/** Asks if its first operand is one of these. */
const onVerb =
  (verb: RegExp, reason: string): Assess =>
  (args) =>
    verb.test(firstOperand(args)) ? ask(reason) : null;

// Tools for live systems ------------------------------------------------------

const READS =
  /^(?:(?:get|describe|list|head)(?:-.+)?|ls|logs?|status|version|whoami|show|info|search|plan|validate|fmt|diff|help|explain|top|view|ps|images|inspect|is-(?:active|enabled|failed)|cat|history|template|lint|output|providers|graph|preview|tail|cluster-info|api-(?:resources|versions)|outdated|doctor|deps|leaves|read)$/;
const CHANGES =
  /^(?:create|delete|update|set|add|remove|deploy|destroy|start|stop|restart|reset|patch|apply|import|export|enable|disable|run|call|submit|cancel|rollback|promote|resize|move|copy|ssh|scp|login|activate|revoke)(?:-.+)?$/;
/** What a verb is about, where that comes first: `fly apps list`. */
const NOUNS =
  /^(?:accounts?|apps?|auth|branches|certs?|config|d1|databases?|db|deployments?|domains?|env|envs|functions?|instances?|ips|kv|machines?|org|organizations|orgs|pages|projects?|queues?|r2|regions?|releases?|repo|secrets?|services?|stacks?|state|teams?|variables?|volumes?|workspaces?)$/;
const SECRETS = /secret|token|password|credential/i;

/** Groups of commands that are called like a verb: `gcloud compute images`. */
const GROUPS =
  /^(?:images|logs?|search|history|template|output|graph|providers)$/;

/**
 * For tools whose verb comes after any number of groups. A resource named
 * like a verb comes later, and so does the value of an option.
 */
function isReadingAnywhere(args: Args, values: string): boolean {
  const { operands } = parseOptions(args, { values, stopsAtOperand: true });
  const end = operands.findIndex(({ text }) => text.startsWith("-"));
  const words = end === -1 ? operands : operands.slice(0, end);
  const at = words.findIndex(
    ({ text }) => READS.test(text) && !GROUPS.test(text),
  );
  return (
    at !== -1 &&
    words.slice(0, at).every(({ isFixed }) => isFixed) &&
    // The first is a group: `gcloud run services list`.
    !words.slice(1).some(({ text }) => CHANGES.test(text))
  );
}

/**
 * Asks unless its verb says that it only looks. Only the word where the verb
 * stands counts: a resource can be called `status` too.
 */
const unlessReading =
  (
    reason: string,
    {
      values = "",
      verb = "after nouns",
      looks = "help",
    }: {
      values?: string;
      verb?: "after nouns" | "second" | "anywhere";
      /** Options that make it only look. */
      looks?: string;
    } = {},
  ): Assess =>
  (args) => {
    const options = parseOptions(args, { values });
    const words = options.operands.map(({ text }) => text);
    const isAboutItself =
      hasExactly(options, looks) ||
      (args.length === 1 && hasExactly(options, "version v V"));
    if (isAboutItself) {
      return null;
    }
    const at =
      verb === "second" ? 1 : words.findIndex((word) => !NOUNS.test(word));
    const before = args[args.indexOf(options.operands[at] ?? HERE) - 1];
    if (verb !== "anywhere" && /^--?(?!no-)[^=]+$/.test(before?.text ?? "")) {
      // `--as view delete`: the word may be the value of that option.
      return ask(reason);
    }
    const isReading =
      verb === "anywhere"
        ? isReadingAnywhere(args, values)
        : READS.test(words[at] ?? "");
    const isSecret = words.slice(0, 4).some((word) => SECRETS.test(word));
    return isReading && !isSecret ? null : ask(reason);
  };

const TERRAFORM = unlessReading(ONLINE);
const FLY = unlessReading(ONLINE, { values: "a app c config o org" });

// The table -------------------------------------------------------------------

export const COMMANDS: Record<string, Assess | undefined> = {
  rm: assessRm,
  unlink: always(ask(DELETES)),
  shred: always(ask("deletes files for good")),
  srm: always(ask("deletes files for good")),
  rimraf: always(ask(DELETES)),
  truncate: always(ask("empties files")),
  find: assessFind,
  dd: (args) =>
    args.some(({ text }) => /^of=\/dev\/(?!null|std)/.test(text))
      ? deny("writes to a device")
      : ask("overwrites a file or a disk"),
  fdisk: always(deny("changes a disk's partitions")),
  parted: always(deny("changes a disk's partitions")),
  diskutil: (args) =>
    /^(?:list|info)$/.test(firstOperand(args)) ? null : deny("changes a disk"),

  sudo: always(deny("runs as administrator and asks for your password")),
  doas: always(deny("runs as administrator and asks for your password")),
  su: always(deny("runs as another user and asks for a password")),

  cd: assessCd,
  pushd: (args, context) => {
    const risk = assessCd(args, context);
    // With an option or `+1` it may not move at all.
    if (args.some(({ text }) => /^[-+]/.test(text))) {
      context.seen.goesTo = [null];
    }
    return risk;
  },
  popd: (_args, context) => {
    context.seen.goesTo = [null];
    return null;
  },
  eval: assessEval,
  // Bash runs what they are given with `-C`, and fills in a list of words.
  mapfile: assessCallback,
  readarray: assessCallback,
  compgen: assessCallback,
  complete: assessCallback,
  enable: (args) => (has(parseOptions(args), "f") ? ask(UNKNOWN) : null),
  source: assessSource,
  ".": assessSource,
  trap: (args, context) => {
    const [action, ...signals] = parseOptions(args).operands;
    return action === undefined || signals.length === 0
      ? null
      : assessCode([action], { ...context, folders: context.everywhere });
  },
  alias: (args, context) =>
    worst(
      args.map((word) =>
        word.text.includes("=")
          ? assessCode(
              [{ ...word, text: word.text.slice(word.text.indexOf("=") + 1) }],
              context,
            )
          : null,
      ),
    ),
  watch: (args, context) =>
    assessCode(
      parseOptions(args, { values: "n interval", stopsAtOperand: true })
        .operands,
      context,
    ),

  git: assessGit,
  gh: assessGh,
  npm: assessPackageManager,
  pnpm: assessPackageManager,
  yarn: assessPackageManager,
  bun: assessPackageManager,
  npx: assessPackageRunner,
  bunx: assessPackageRunner,
  pnpx: assessPackageRunner,
  make: (args) => assessTaskNames(parseOptions(args).operands),
  just: (args) => assessTaskNames(parseOptions(args).operands),
  turbo: (args) => assessTaskNames(parseOptions(args).operands),
  nx: (args) => assessTaskNames(parseOptions(args).operands),
  cargo: onVerb(/^(?:publish|yank|owner)$/, PUBLISHES),
  gem: onVerb(/^(?:push|yank)$/, PUBLISHES),
  twine: always(ask(PUBLISHES)),
  changeset: onVerb(/^publish$/, PUBLISHES),
  lerna: onVerb(/^publish$/, PUBLISHES),
  np: always(ask(PUBLISHES)),
  "semantic-release": always(ask(PUBLISHES)),

  // Programs that write where they are told.
  sort: (args, context) =>
    assessWrites(
      valuesOf(
        parseOptions(args, { values: "o k t S T output key" }),
        "o output",
      ),
      context,
    ),
  patch: (args, context) =>
    assessWrites(
      parseOptions(args, { values: "d i p o r F input output directory" })
        .operands,
      context,
    ),
  tee: (args, context) => assessWrites(parseOptions(args).operands, context),
  cp: assessCopy,
  install: assessCopy,
  mv: (args, context) =>
    worst([
      assessCopy(args, context),
      assessWrites(parseOptions(args, COPY).operands, context),
    ]),
  ln: assessLink,
  sed: assessSed,
  tar: assessTar,
  unzip: (args, context) => {
    const options = parseOptions(args, { values: "d x P" });
    const folders = valuesOf(options, "d");
    return has(options, "l p t v Z z")
      ? null
      : assessWrites(folders.length > 0 ? folders : [HERE], context);
  },
  chmod: assessRecursive,
  chown: assessRecursive,

  curl: assessCurl,
  wget: assessWget,
  rsync: assessRsync,
  ssh: always(ask(REMOTE)),
  scp: always(ask(REMOTE)),
  sftp: always(ask(REMOTE)),
  ftp: always(ask(REMOTE)),
  telnet: always(ask(REMOTE)),
  nc: always(ask(REMOTE)),
  ncat: always(ask(REMOTE)),
  socat: always(ask(REMOTE)),

  kill: assessKill,
  pkill: always(ask("stops running programs")),
  killall: always(ask("stops running programs")),
  ps: (args) =>
    // Without a dash, `e` adds each program's variables. So does `-E`.
    args.some(({ text }) =>
      /^(?:[a-zA-Z]*e[a-zA-Z]*|-[a-zA-Z]*E.*)$/.test(text),
    ) && !args.every(({ text }) => /^-[a-z]+$/.test(text))
      ? ask("shows the variables of other programs")
      : null,
  shutdown: always(ask("turns this computer off")),
  reboot: always(ask("restarts this computer")),
  halt: always(ask("turns this computer off")),
  launchctl: unlessReading(SYSTEM),
  systemctl: unlessReading(SYSTEM, {
    values: "t type p property state H host n lines o output",
  }),
  service: unlessReading(SYSTEM, { verb: "second" }),
  crontab: (args) => (hasExactly(parseOptions(args), "l") ? null : ask(SYSTEM)),
  defaults: (args) => (firstOperand(args) === "read" ? null : ask(SYSTEM)),
  osascript: always(askOutside("controls other apps")),
  security: always(ask("uses your keychain")),
  brew: unlessReading(SYSTEM, { looks: "help prefix" }),
  apt: unlessReading(SYSTEM),
  "apt-get": unlessReading(SYSTEM),
  dnf: unlessReading(SYSTEM),
  yum: unlessReading(SYSTEM),
  pacman: always(ask(SYSTEM)),
  apk: unlessReading(SYSTEM),

  docker: assessDocker,
  podman: assessDocker,
  "docker-compose": assessCompose,
  kubectl: unlessReading(ONLINE, {
    values:
      "n namespace context kubeconfig cluster user s server l selector o output f filename c container",
  }),
  helm: unlessReading(ONLINE, {
    values: "n namespace kube-context kubeconfig o output f values version",
  }),
  terraform: TERRAFORM,
  tofu: TERRAFORM,
  pulumi: unlessReading(ONLINE, { values: "s stack C cwd" }),
  aws: unlessReading(ONLINE, {
    values: "profile region output endpoint-url query",
    verb: "second",
  }),
  gcloud: unlessReading(ONLINE, {
    values: "project format filter zone region account configuration",
    verb: "anywhere",
  }),
  az: unlessReading(ONLINE, {
    values: "g resource-group n name o output subscription query",
    verb: "anywhere",
  }),
  vercel: unlessReading(ONLINE, { values: "S scope t token cwd" }),
  netlify: unlessReading(ONLINE, { values: "s site filter" }),
  fly: FLY,
  flyctl: FLY,
  railway: unlessReading(ONLINE, { values: "s service e environment" }),
  heroku: unlessReading(ONLINE, { values: "a app r remote" }),
  wrangler: unlessReading(ONLINE, { values: "c config e env name" }),
  firebase: unlessReading(ONLINE, { values: "P project" }),
  supabase: unlessReading(ONLINE, { values: "project-ref workdir" }),

  psql: assessPsql,
  mysql: assessMysql,
  mariadb: assessMysql,
  sqlite3: (args, context) =>
    assessSql(
      parseOptions(args).operands.slice(1),
      parseOptions(args),
      context,
    ),
  mongosh: (args) =>
    hasExactly(parseOptions(args), "version help") ? null : ask(DATABASE),
  "redis-cli": always(ask(DATABASE)),
  dropdb: always(ask("deletes a database")),
  prisma: (args) =>
    /^(?:migrate (?:dev|deploy|reset|resolve)|db (?:push|execute|seed))/.test(
      parseOptions(args, { values: "schema config" })
        .operands.map(({ text }) => text)
        .join(" "),
    )
      ? ask(DATABASE)
      : null,
  "drizzle-kit": onVerb(/^(?:push|migrate|drop)$/, DATABASE),
  rails: (args) => assessTaskNames(parseOptions(args).operands),
  rake: (args) => assessTaskNames(parseOptions(args).operands),
};

// Files -----------------------------------------------------------------------

/** The folder a command runs in. */
const HERE: ShellWord = {
  text: ".",
  raw: ".",
  isFixed: true,
  isPattern: false,
  splits: false,
};

function assessCd(args: Args, context: Context): Risk | null {
  const [target] = parseOptions(args).operands;
  context.seen.goesTo = foldersOf(target, context);
  // `CDPATH= cd a` is a common way to make sure that it has no effect.
  return isSet("CDPATH", context.earlier) &&
    textsOf("CDPATH", context)?.every((text) => text === "") !== true
    ? ask("goes to a folder that is only known once it runs")
    : null;
}

function assessCallback(args: Args): Risk | null {
  const options = parseOptions(args, { values: "A C F G P S W X c d n O s u" });
  const lists = valuesOf(options, "W");
  return has(options, "C") || lists.some(({ text }) => /[$`]/.test(text))
    ? ask(UNKNOWN)
    : null;
}

/** The folders `cd` may lead to, or null for one that only bash knows. */
function foldersOf(
  target: ShellWord | undefined,
  context: Context,
): (string | null)[] {
  if (target === undefined) {
    return [context.home];
  }
  const paths = target.text === "-" ? [] : pathsOf(target, context);
  if (paths.length === 0) {
    return [null];
  }
  // `cd link/..` goes back to where the link is.
  const named = /^[^~$/].*\/\.\.(?:\/|$)/.test(target.text)
    ? context.folders.map((folder) => path.resolve(folder, target.text))
    : [];
  return [...new Set([...paths, ...named].map(realPathOf))];
}

/** The folder that `~/*`, `*` or `/.*` is all of. */
function withoutWildcard(text: string): string {
  return /^[*?.]*\*[*?.]*$/.test(text)
    ? "."
    : text.replace(/\/(?:[*?.]*\*[*?.]*|\.)?$/, "") || (text === "" ? "" : "/");
}

function assessRm(args: Args, context: Context): Risk {
  const options = parseOptions(args);
  const isRecursive = has(options, "r R recursive");
  const targets = options.operands.flatMap((word) =>
    pathsOf({ ...word, text: withoutWildcard(word.text) }, context),
  );
  const { root, home } = context;
  if (isRecursive) {
    const precious = [root, ...(home === null ? [] : [realPathOf(home)])];
    for (const target of targets) {
      const real = realPathOf(target);
      if (
        real !== root &&
        precious.some(
          (folder) => contains(real, folder) || matches(target, folder),
        )
      ) {
        return deny("deletes your home folder, or the folder of this project");
      }
    }
  }
  if (targets.includes(root)) {
    return ask("deletes the whole project");
  }
  const isOutside = targets.some(
    (target) => assessChangedFile(target, context) !== null,
  );
  return ask(
    isOutside
      ? "deletes files outside the project, or git's own files"
      : isRecursive
        ? "deletes folders and all that is in them"
        : DELETES,
  );
}

/** Whether a wildcard, as in `/U*`, takes in a folder or one above it. */
function matches(pattern: string, folder: string): boolean {
  if (!/[*?[]/.test(pattern)) {
    return false;
  }
  const glob = new Bun.Glob(pattern);
  for (let at = folder; at !== path.dirname(at); at = path.dirname(at)) {
    if (glob.match(at)) {
      return true;
    }
  }
  return false;
}

function assessFind(args: Args, context: Context): Risk | null {
  const risks: (Risk | null)[] = [];
  const from = startsOf(args);
  args.forEach(({ text }, index) => {
    if (text === "-delete") {
      risks.push(ask("deletes every file it finds"));
    } else if (/^-f(?:print0?|printf|ls)$/.test(text)) {
      risks.push(assessWrites(args.slice(index + 1, index + 2), context));
    } else if (/^-(?:exec|ok)(?:dir)?$/.test(text)) {
      const rest = args.slice(index + 1);
      const end = rest.findIndex((word) => /^[;+]$/.test(word.text));
      const words = rest.slice(0, end === -1 ? undefined : end);
      const inFolder = text.endsWith("dir")
        ? {
            ...context,
            folders: from.flatMap((folder) => pathsOf(folder, context)),
          }
        : context;
      risks.push(
        // `{}` is a file below one of these.
        ...from.map((folder) =>
          context.assessWords(
            words.map((word) => ({
              ...word,
              text: word.text.replaceAll("{}", `${folder.text}/{}`),
            })),
            inFolder,
          ),
        ),
        // Which one, only `find` knows.
        context.assessWords(putUnknown(words, "{}"), inFolder),
      );
    }
  });
  return worst(risks);
}

/** The folders that `find` looks in. */
function startsOf(args: Args): Args {
  const start = args.findIndex(({ text }) => !/^-[A-Zdsxf]+$/.test(text));
  const rest = start === -1 ? [] : args.slice(start);
  const end = rest.findIndex(({ text }) => /^[-(!]/.test(text));
  const folders = end === -1 ? rest : rest.slice(0, end);
  return folders.length === 0 ? [HERE] : folders;
}

function assessRecursive(args: Args): Risk | null {
  return has(parseOptions(args), "R recursive")
    ? ask("changes who can use every file in a folder")
    : null;
}

const COPY = {
  values: "t target-directory S suffix m mode o owner g group",
  flags:
    "a b c d f H i L l n N P p R r s T u v X x archive force interactive link no-clobber no-dereference dereference parents preserve recursive symbolic-link update verbose no-target-directory backup one-file-system",
};

/** The last operand, or all where one may be the value of an option. */
const destinationOf = ({ operands, hasUnknown }: Options) =>
  hasUnknown ? operands : operands.slice(-1);

function assessCopy(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, COPY);
  const folders = valuesOf(options, "t target-directory");
  return assessWrites(
    folders.length > 0 ? folders : destinationOf(options),
    context,
  );
}

const TAR_VALUES =
  "C f b T X I K directory file files-from exclude exclude-from use-compress-program strip-components transform";

/** `tar xfC a.tgz b`: its first word can be letters, then their values. */
function spellOutTar(args: Args): Args {
  const [first, ...rest] = args;
  if (first === undefined || !/^[a-zA-Z]+$/.test(first.text)) {
    return args;
  }
  const takesValue = TAR_VALUES.split(" ");
  const left = [...rest];
  const letters = [...first.text].flatMap((letter) => {
    const option = { ...first, text: `-${letter}`, raw: `-${letter}` };
    const value = takesValue.includes(letter) ? left.shift() : undefined;
    return value === undefined ? [option] : [option, value];
  });
  return [...letters, ...left];
}

function assessTar(args: Args, context: Context): Risk | null {
  const options = parseOptions(spellOutTar(args), { values: TAR_VALUES });
  if (!has(options, "x extract get")) {
    return has(options, "t list")
      ? null
      : assessWrites(valuesOf(options, "f file"), context);
  }
  const folders = valuesOf(options, "C directory");
  return hasExactly(options, "O to-stdout")
    ? null
    : assessWrites(folders.length > 0 ? folders : [HERE], context);
}

/** Through a link to a file outside, a later write goes there too. */
function assessLink(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, COPY);
  const folders = valuesOf(options, "t target-directory");
  const { operands } = options;
  const sources =
    folders.length > 0 || operands.length === 1
      ? operands
      : operands.slice(0, -1);
  const [link] = folders.length > 0 ? folders : operands.slice(-1);
  // The target of a symbolic link is relative to the folder it ends up in.
  const from =
    link === undefined || !has(options, "s symbolic")
      ? context.folders
      : pathsOf(link, context).flatMap((file) =>
          context.earlier.length === 0 && isFolder(file)
            ? [file]
            : [file, path.dirname(file)],
        );
  const isOutside =
    assessWrites(sources, { ...context, folders: from }) !== null;
  return worst([
    assessCopy(args, context),
    isOutside ? ask("links to a file outside the project") : null,
  ]);
}

function assessSed(args: Args, context: Context): Risk | null {
  // On macOS `-i` takes the next word, which is mostly empty.
  const options = parseOptions(
    args.filter(({ text }) => text !== ""),
    { values: "e f expression file" },
  );
  if (!has(options, "i I in-place")) {
    return null;
  }
  const hasScript = has(options, "e f expression file");
  return assessWrites(options.operands.slice(hasScript ? 0 : 1), context);
}

function assessRsync(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values:
      "e rsh f filter exclude include exclude-from include-from files-from timeout contimeout chmod chown port bwlimit max-size min-size temp-dir T backup-dir suffix log-file out-format info debug compare-dest copy-dest link-dest partial-dir",
    flags:
      "0 a b c C d D g h H i I k K l L m n o O p P q r R S t u v W x X y z 8 A E J N U archive checksum compress delete dry-run existing human-readable ignore-existing inplace itemize-changes no-perms no-owner no-group partial perms progress quiet recursive relative size-only stats times update verbose version whole-file",
  });
  if (
    has(options, "e rsh") ||
    options.operands.some(({ text }) => /^(?:[^/]+:|rsync:)/.test(text))
  ) {
    return ask(REMOTE);
  }
  return options.given.some(({ name }) => /^(?:del|remove-s)/.test(name))
    ? ask(DELETES)
    : assessWrites(
        [
          ...destinationOf(options),
          ...valuesOf(options, "T temp-dir backup-dir log-file partial-dir"),
        ],
        context,
      );
}

function assessKill(args: Args, { earlier }: Context): Risk | null {
  const [first, ...rest] = args;
  if (first === undefined || /^-(?:0|l|L)$/.test(first.text)) {
    return null;
  }
  const hasSignal = /^-./.test(first.text) && first.text !== "--";
  const takesName = /^-[sn]$/.test(first.text);
  const targets = hasSignal ? rest.slice(takesName ? 1 : 0) : args;
  /** Whether a variable holds a program that the script itself started. */
  const isOwn = (text: string) => {
    const variable = /^\$\{?(\w+)\}?$/.exec(text)?.[1];
    return earlier.some(({ words }) =>
      words.some(({ raw }) => raw === `${variable}=$!`),
    );
  };
  return targets.every(
    ({ text }) => /^(?:%\d*|\$!|--)$/.test(text) || isOwn(text),
  )
    ? null
    : ask("stops a running program");
}

// The network -----------------------------------------------------------------

const SENDS = "sends data to another machine";

/**
 * An address on this machine. Strict, since a program may read the rest in
 * another way: in `localhost:80@example.com`, `localhost` is a user name.
 */
const LOCAL_HOST =
  "^(?:https?:\\/\\/)?(?:localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1\\])";
const LOCAL_URL = new RegExp(`${LOCAL_HOST}(?::\\d+)?(?:\\/.*)?$`, "s");
const LOCAL_ON_PORT = new RegExp(
  `${LOCAL_HOST}:\\$\\{?(\\w+)\\}?(?:\\/.*)?$`,
  "s",
);

/** Settings that send a request another way. */
const REDIRECTS_REQUESTS =
  /^(?:(?:https?|all|ftp)_proxy|curl_home|home|xdg_config_home|wgetrc)\+?=./i;

function isLocal(url: ShellWord, { earlier }: Context): boolean {
  const { text, raw, isFixed } = url;
  const port = LOCAL_ON_PORT.exec(text)?.[1];
  // The user's own `PORT` is a number. One that the script sets may not be.
  if (port === undefined ? !LOCAL_URL.test(text) : isSet(port, earlier)) {
    return false;
  }
  // Without quotes, what isn't known can be a second address.
  const isOneWord = /^"[^"]*"$/.test(raw);
  return (
    isFixed ||
    isOneWord ||
    (!/\$[({]|`/.test(text.replace(/\$\{\w+\}/g, "")) &&
      ![...text.matchAll(/\$\{?(\w+)/g)].some(([, name = ""]) =>
        isSet(name, earlier),
      ))
  );
}

const changesData = (methods: readonly ShellWord[]) =>
  methods.some(({ text }) => !/^(?:GET|HEAD|OPTIONS)$/i.test(text));

const areLocal = (urls: Args, context: Context) =>
  urls.length > 0 &&
  urls.every((url) => isLocal(url, context)) &&
  !context.earlier.some(({ words }) =>
    words.some(({ text }) => REDIRECTS_REQUESTS.test(text)),
  );

const CURL_OPTIONS = {
  values:
    "A b c C d D e E F H K m o P Q r t T u U w x X y Y z data data-raw data-binary data-urlencode data-ascii form form-string json header user user-agent request output url url-query max-time connect-timeout retry retry-delay retry-max-time write-out cookie cookie-jar cacert capath cert key upload-file proxy preproxy proxy-user resolve connect-to config referer range limit-rate dump-header noproxy unix-socket output-dir trace trace-ascii stderr max-redirs interface aws-sigv4 oauth2-bearer",
  flags: "head fail insecure",
};

function assessCurl(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, CURL_OPTIONS);
  const sends =
    // All that start with `data`, `form` or `json` send something.
    options.given.some(({ name }) =>
      /^(?:[dFTK]|data.*|form.*|json|up.*|config|variable|expand-.*)$/.test(
        name,
      ),
    ) ||
    has(options, "json") ||
    // `@file` sends what is in it.
    valuesOf(options, "H header").some(({ text }) => text.startsWith("@")) ||
    changesData(valuesOf(options, "X request"));
  const goesElsewhere = has(
    options,
    "x K proxy preproxy socks4 socks4a socks5 socks5-hostname resolve connect-to config",
  );
  const urls = [...options.operands, ...valuesOf(options, "url")];
  return worst([
    assessWrites(
      valuesOf(
        options,
        "o c D output cookie-jar dump-header output-dir trace trace-ascii stderr",
      ),
      context,
    ),
    sends && (goesElsewhere || !areLocal(urls, context)) ? ask(SENDS) : null,
  ]);
}

function assessWget(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values:
      "a A B D e i I l o O P Q R t T U w X method post-data post-file body-data body-file output-document output-file append-output directory-prefix execute header input-file tries timeout user password",
  });
  const sends =
    has(options, "e execute post-data post-file body-data body-file") ||
    changesData(valuesOf(options, "method"));
  return worst([
    assessWrites(
      valuesOf(
        options,
        "a o O P output-document output-file append-output directory-prefix",
      ),
      context,
    ),
    sends && (has(options, "e execute") || !areLocal(options.operands, context))
      ? ask(SENDS)
      : null,
  ]);
}

function assessGh(args: Args): Risk | null {
  const options = parseOptions(args, {
    values:
      "R repo X method f raw-field F field H header q jq t template input hostname L limit json",
  });
  const [group, verb] = options.operands.map(({ text }) => text);
  const CHANGES_GITHUB = "changes something on GitHub";
  if (group === "api") {
    return has(options, "f F field raw-field input") ||
      changesData(valuesOf(options, "X method"))
      ? ask(CHANGES_GITHUB)
      : null;
  }
  if (group === "auth") {
    return verb === "status" && !has(options, "t show-token")
      ? null
      : ask("uses your GitHub sign-in");
  }
  return group === undefined ||
    group === "search" ||
    group === "status" ||
    /^(?:view|list|status|diff|checks|watch|download|checkout|clone)$/.test(
      verb ?? "",
    )
    ? null
    : ask(CHANGES_GITHUB);
}

// Package managers ------------------------------------------------------------

/** Tools of a project that are worth a look when a package manager runs them. */
const PROJECT_TOOLS = new Set([
  "prisma",
  "drizzle-kit",
  "rimraf",
  "vercel",
  "netlify",
  "wrangler",
  "firebase",
  "supabase",
  "railway",
  "heroku",
  "changeset",
  "lerna",
  "np",
  "semantic-release",
]);

/** `npx tool@version …` and `bunx`. */
function assessPackageRunner(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values: "p package c call w workspace",
    flags:
      "y q b yes no quiet bun no-install ignore-existing ws workspaces silent",
    stopsAtOperand: true,
  });
  if (options.hasUnknown) {
    return ask(UNKNOWN);
  }
  const [first, ...rest] = options.operands;
  return worst([
    ...valuesOf(options, "c call").map((code) => assessCode([code], context)),
    first === undefined
      ? null
      : context.assessWords(
          [
            { ...first, text: first.text.replace(/(?<=.)@[^/]*$/, "") },
            ...rest,
          ],
          context,
        ),
  ]);
}

const PACKAGE_VALUES = new Set(
  "--cwd --prefix --dir --filter --workspace --registry --config --loglevel --tag --otp -C -F".split(
    " ",
  ),
);
const PACKAGE_FLAGS =
  /^(?:-[sqrdyvhDEbg]|--(?:silent|quiet|recursive|workspaces|if-present|parallel|stream|bun|watch|hot|smol|yes|verbose|global|exact|no-install|frozen-lockfile|save-dev|workspace-root))$/;

/**
 * Where its command may start. After an option that we don't know there are
 * two places: the next word may be its value.
 */
function commandsIn(args: Args): Args[] {
  const found: Args[] = [];
  let mayBeValue = false;
  for (let index = 0; index < args.length; index += 1) {
    const text = args[index]?.text ?? "";
    if (!text.startsWith("-") || text === "-") {
      found.push(args.slice(index));
      if (!mayBeValue) {
        return found;
      }
      mayBeValue = false;
    } else if (PACKAGE_VALUES.has(text)) {
      index += 1;
    } else {
      mayBeValue = !text.includes("=") && !PACKAGE_FLAGS.test(text);
    }
  }
  return found;
}

function assessPackageManager(args: Args, context: Context): Risk | null {
  const code = args.findIndex(({ text }) =>
    /^(?:-\w*[ep]|--eval|--print)(?:=|$)/.test(text),
  );
  return worst([
    code === -1
      ? null
      : assessCodeText(
          args
            .slice(code)
            .map(({ text }) => text)
            .join("\n"),
        ),
    ...commandsIn(args).map((words) =>
      assessPackageCommand(words, args, context),
    ),
  ]);
}

const INSTALLS = "installs or removes programs outside the project";

function assessPackageCommand(
  [command, ...rest]: Args,
  all: Args,
  context: Context,
): Risk | null {
  const verb = command?.text ?? "";
  const isReading =
    /^(?:own|acc)/.test(verb) && /^(?:ls|list|get)$/.test(rest[0]?.text ?? "");
  // npm takes the start of a name for all of it.
  if (
    /^(?:pu|pub|publ|publi|publis|publish|unp.*|depr.*|dist-tags?|own.*|author|acc.*)$/.test(
      verb,
    )
  ) {
    return isReading ? null : ask(PUBLISHES);
  }
  switch (command?.text) {
    case undefined:
      return null;
    case "x":
    case "exec":
    case "dlx":
      return assessPackageRunner(rest, context);
    case "npm":
      return assessPackageManager(rest, context);
    case "global":
      return ask(INSTALLS);
    case "workspace":
      return assessPackageManager(rest.slice(1), context);
    case "workspaces": {
      const start = rest.findIndex(({ text }) => /^(?:run|exec)$/.test(text));
      return start === -1
        ? null
        : assessPackageManager(rest.slice(start), context);
    }
    case "run":
    case "run-script":
    // npm knows these too.
    case "rum":
    case "urn":
      return worst(commandsIn(rest).map((words) => assessTask(words, context)));
  }
  const options: Options = parseOptions(all);
  const isGlobal =
    hasExactly(options, "g global") ||
    all.some(({ text }) => text === "--location=global") ||
    valuesOf(parseOptions(all, { values: "location" }), "location").some(
      ({ text }) => text === "global",
    );
  return isGlobal && !/^(?:ls|list|bin|root)$/.test(command?.text ?? "")
    ? ask(INSTALLS)
    : assessTask(
        [...(command === undefined ? [] : [command]), ...rest],
        context,
      );
}

/** A script of the project's, a tool of its, or a file. */
function assessTask(words: Args, context: Context): Risk | null {
  const [task] = words;
  if (task === undefined) {
    return null;
  }
  if (isStdin(task)) {
    return assessCodeInput(context);
  }
  return PROJECT_TOOLS.has(task.text)
    ? context.assessWords(words, context)
    : worst([assessTaskNames([task]), assessScriptFile(task, context)]);
}

/** A project's own scripts aren't read, but some names say enough. */
function assessTaskNames(names: Args): Risk | null {
  for (const { text } of names) {
    if (/^(?:db|prisma)[:_-](?!generate|studio|validate|format)/.test(text)) {
      return ask(DATABASE);
    }
    if (
      /(?:^|[:_-])(?:deploy|publish|release|destroy|rollback)(?:$|[:_-])/.test(
        text,
      )
    ) {
      return ask(ONLINE);
    }
  }
  return null;
}

// Containers and databases ----------------------------------------------------

const DELETES_CONTAINERS = "deletes containers, images or their data";

function assessDocker(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values: "H host c context l log-level config",
    stopsAtOperand: true,
  });
  const [command, ...rest] = options.operands;
  switch (command?.text) {
    case "compose":
      return assessCompose(rest, context);
    case "push":
      return ask(ONLINE);
    case "exec":
    case "run":
      return assessInContainer(rest, context);
    case "rm":
    case "rmi":
    case "kill":
      return ask(DELETES_CONTAINERS);
    case "builder":
    case "buildx":
    case "container":
    case "image":
    case "network":
    case "system":
    case "volume":
      return /^(?:rm|prune|kill|remove)$/.test(firstOperand(rest))
        ? ask(DELETES_CONTAINERS)
        : firstOperand(rest) === "push" || has(parseOptions(rest), "push")
          ? ask(ONLINE)
          : null;
    case "build":
      return hasExactly(parseOptions(rest), "push") ? ask(ONLINE) : null;
    default:
      return null;
  }
}

/**
 * What runs in a container mostly stays there, but its database can be the
 * one that counts.
 */
function assessInContainer(args: Args, context: Context): Risk | null {
  const start = args.findIndex(({ text }) =>
    /^(?:psql|mysql|mariadb|mongosh|redis-cli|dropdb)$/.test(
      path.basename(text),
    ),
  );
  return start === -1 ? null : context.assessWords(args.slice(start), context);
}

function assessCompose(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values:
      "f file p project-name env-file profile project-directory ansi progress parallel",
    stopsAtOperand: true,
  });
  const [command, ...rest] = options.operands;
  switch (command?.text) {
    case "push":
      return ask(ONLINE);
    case "exec":
    case "run":
      return assessInContainer(rest, context);
    case "rm":
    case "kill":
      return ask(DELETES_CONTAINERS);
    case "down":
      return has(parseOptions(rest), "v volumes rmi")
        ? ask(DELETES_CONTAINERS)
        : null;
    default:
      return null;
  }
}

const READS_SQL =
  /^(?:select|show|explain|pragma|describe|desc|with|values|table|\.(?:tables|schema|indexes|dump|headers|mode)|\\)/i;
const CHANGES_SQL =
  /\b(?:drop|delete|truncate|update|insert|alter|create|replace|grant|revoke|into|copy|call|do|merge|vacuum|reindex|attach|writefile|load_extension|edit)\b/i;

/** psql's own commands, but for those that only look. */
const CHANGES_PSQL =
  /\\(?!(?:d\w*\+?|l\+?|x|timing|conninfo|pset|z|encoding)(?:\s|$))/;

/** Asks unless all it is told to run only reads. */
function assessSql(
  statements: readonly ShellWord[],
  options: Options,
  context: Context,
): Risk | null {
  if (hasExactly(options, "version help V")) {
    return null;
  }
  const all = [
    ...statements.map(({ text }) => text),
    ...(context.input === null ? [] : [context.input.text]),
  ]
    .flatMap((text) => text.split(/;|\n(?=\\|\.)/))
    .map((text) => text.trim())
    .filter(Boolean);
  if (statements.length === 0) {
    context.seen.isOpen = true;
  }
  return all.length > 0 &&
    all.every(
      (text) =>
        READS_SQL.test(text) &&
        !CHANGES_SQL.test(text) &&
        !CHANGES_PSQL.test(text),
    )
    ? null
    : ask(DATABASE);
}

function assessPsql(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values:
      "c d f F h L o p P R T U v command dbname file host log-file output port pset set username variable",
  });
  if (has(options, "f o L file output log-file")) {
    return ask(DATABASE);
  }
  return hasExactly(options, "l list")
    ? null
    : assessSql(valuesOf(options, "c command"), options, context);
}

function assessMysql(args: Args, context: Context): Risk | null {
  const options = parseOptions(args, {
    values: "D e h P S u database execute host port socket user",
  });
  return assessSql(valuesOf(options, "e execute"), options, context);
}
