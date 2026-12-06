import type {
  DataType,
  NodeCategory,
  NodeDefinition,
  ParamDef,
  PortDef,
  RiskLevel,
} from "./types";

const port = (type: DataType, id = "in", label = "Input"): PortDef => ({
  id,
  label,
  type,
});

const out = (type: DataType, id = "out", label = "Output"): PortDef => ({
  id,
  label,
  type,
});

const num = (
  key: string,
  label: string,
  def: number,
  description?: string,
  extra: Partial<ParamDef> = {},
): ParamDef => ({
  key,
  label,
  type: "number",
  default: def,
  description,
  min: 0,
  ...extra,
});

const bool = (
  key: string,
  label: string,
  def: boolean,
  description?: string,
): ParamDef => ({
  key,
  label,
  type: "boolean",
  default: def,
  description,
});

const text = (
  key: string,
  label: string,
  def = "",
  description?: string,
  placeholder?: string,
): ParamDef => ({
  key,
  label,
  type: "text",
  default: def,
  description,
  placeholder,
});

const area = (
  key: string,
  label: string,
  def = "",
  description?: string,
  placeholder?: string,
): ParamDef => ({
  key,
  label,
  type: "textarea",
  default: def,
  description,
  placeholder,
});

const select = (
  key: string,
  label: string,
  def: string,
  options: string[],
  description?: string,
): ParamDef => ({
  key,
  label,
  type: "select",
  default: def,
  description,
  options: options.map((value) => ({ label: value, value })),
});

interface DefInput {
  type: string;
  label: string;
  category: NodeCategory;
  description: string;
  icon: string;
  inputs: PortDef[];
  outputs: PortDef[];
  params?: ParamDef[];
  risk?: RiskLevel;
  requiresScope?: boolean;
  requiresApproval?: boolean;
  runnable?: boolean;
  exampleOutput?: unknown;
}

const def = (d: DefInput): NodeDefinition => ({
  risk: "active",
  requiresScope: true,
  runnable: true,
  params: [],
  ...d,
});

export const BUILTIN_NODES: NodeDefinition[] = [
  def({
    type: "start",
    label: "Start",
    category: "Input & Control",
    description: "Entry point of the workflow. Exactly one per flow.",
    icon: "Play",
    inputs: [],
    outputs: [out("any", "out", "Trigger")],
    risk: "safe",
    requiresScope: false,
    exampleOutput: { started: true },
  }),
  def({
    type: "target-input",
    label: "Target Input",
    category: "Input & Control",
    description:
      "Declare root domains or base URLs. Values seed the run scope.",
    icon: "Crosshair",
    inputs: [port("any", "in", "Trigger")],
    outputs: [out("target-list", "out", "Targets")],
    params: [
      area(
        "targets",
        "Targets",
        "example.com",
        "One domain or URL per line. Wildcards allowed at the run-scope layer, not here.",
        "example.com\nhttps://app.example.com",
      ),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: ["example.com"],
  }),
  def({
    type: "scope-guard",
    label: "Scope Guard",
    category: "Input & Control",
    description:
      "Mandatory gate. Filters targets and blocks every out-of-scope request.",
    icon: "ShieldCheck",
    inputs: [port("target-list")],
    outputs: [out("target-list", "out", "In-scope")],
    params: [
      area(
        "allow",
        "Additional allow patterns",
        "",
        "One per line. Supports exact hosts, *.wildcards and CIDR-less IPs.",
        "*.example.com\napi.example.org",
      ),
      area(
        "deny",
        "Deny patterns",
        "",
        "Deny always wins over allow.",
        "admin.example.com",
      ),
      bool("strict", "Strict canonicalization", true, "Lowercase, strip ports on matching."),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: ["example.com", "api.example.com"],
  }),
  def({
    type: "condition",
    label: "Condition",
    category: "Input & Control",
    description:
      "Split values by a predicate. Emits two typed branches (true / false).",
    icon: "GitBranch",
    inputs: [port("any")],
    outputs: [
      out("any", "true", "True"),
      out("any", "false", "False"),
    ],
    params: [
      text("path", "Value path", "status", "Dot path applied to each item.", "status"),
      select(
        "operator",
        "Operator",
        "eq",
        ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "not_contains", "exists", "regex"],
      ),
      text("value", "Compare value", "200"),
      bool("coerceNumber", "Numeric comparison", true),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: { true: [], false: [] },
  }),
  def({
    type: "merge",
    label: "Merge / Dedup",
    category: "Input & Control",
    description:
      "Combine up to four streams, flatten lists and deduplicate.",
    icon: "Merge",
    inputs: [
      port("any", "a", "A"),
      port("any", "b", "B"),
      port("any", "c", "C"),
      port("any", "d", "D"),
    ],
    outputs: [out("any", "out", "Merged")],
    params: [
      bool("dedupe", "Deduplicate", true),
      bool("sort", "Sort output", false),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: ["api.example.com", "www.example.com"],
  }),
  def({
    type: "loop",
    label: "For Each",
    category: "Input & Control",
    description:
      "Fan out the body between this node and Loop End, one iteration per item.",
    icon: "Repeat",
    inputs: [port("any")],
    outputs: [out("any", "item", "Item"), out("number", "index", "Index")],
    params: [
      num("maxIterations", "Max iterations", 50, "Safety cap.", {
        min: 1,
        max: 2000,
      }),
      num("concurrency", "Iteration concurrency", 3, "Parallel iterations.", {
        min: 1,
        max: 32,
      }),
    ],
    risk: "safe",
    requiresScope: false,
    runnable: false,
    exampleOutput: { item: "https://example.com", index: 0 },
  }),
  def({
    type: "loop-end",
    label: "Loop End",
    category: "Input & Control",
    description:
      "Closes a For Each body and aggregates each iteration into one list.",
    icon: "Repeat2",
    inputs: [port("any", "in", "Body result")],
    outputs: [out("any", "out", "Aggregated")],
    risk: "safe",
    requiresScope: false,
    runnable: false,
    exampleOutput: [],
  }),
  def({
    type: "hitl",
    label: "Human Approval",
    category: "Input & Control",
    description:
      "Pause the run and require explicit human approval before continuing.",
    icon: "UserCheck",
    inputs: [port("any")],
    outputs: [out("any", "out", "Approved")],
    params: [
      area(
        "prompt",
        "Approval prompt",
        "Review the upstream evidence and approve the next risky step.",
      ),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: { approved: true },
  }),
  def({
    type: "output",
    label: "Output / Report",
    category: "Input & Control",
    description:
      "Terminal node. Snapshots the stream into the run report artifact.",
    icon: "FileOutput",
    inputs: [port("any")],
    outputs: [],
    params: [
      text("title", "Report title", "Workflow output"),
      bool("snapshot", "Persist snapshot to evidence store", true),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: { saved: true },
  }),

  def({
    type: "subfinder",
    label: "Subfinder",
    category: "Reconnaissance",
    description: "Passive subdomain enumeration across 30+ sources.",
    icon: "Radar",
    inputs: [port("target-list", "in", "Domains")],
    outputs: [out("subdomain-list", "out", "Subdomains")],
    params: [
      bool("allSources", "Use all sources", false),
      bool("recursive", "Recursive enumeration", false),
      num("timeout", "Timeout (s)", 180, undefined, { max: 1800 }),
      text("extraArgs", "Extra flags", "", "Appended verbatim."),
    ],
    risk: "active",
    exampleOutput: ["api.example.com", "dev.example.com"],
  }),
  def({
    type: "amass",
    label: "Amass",
    category: "Reconnaissance",
    description: "Attack-surface mapping with active/passive modes.",
    icon: "Network",
    inputs: [port("target-list", "in", "Domains")],
    outputs: [out("subdomain-list", "out", "Subdomains")],
    params: [
      bool("passive", "Passive only", true, "Disable active techniques."),
      num("timeout", "Timeout (s)", 300, undefined, { max: 3600 }),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "active",
    exampleOutput: ["vpn.example.com"],
  }),
  def({
    type: "crt-sh",
    label: "crt.sh",
    category: "Reconnaissance",
    description: "Certificate transparency log mining (passive, rate limited).",
    icon: "Certificate",
    inputs: [port("target-list", "in", "Domains")],
    outputs: [out("subdomain-list", "out", "Subdomains")],
    params: [
      bool("includeExpired", "Include expired certs", false),
      num("timeout", "Timeout (s)", 30),
    ],
    risk: "active",
    exampleOutput: ["*.example.com", "mail.example.com"],
  }),
  def({
    type: "dnsx",
    label: "dnsx",
    category: "Reconnaissance",
    description: "Bulk DNS resolution to filter live hostnames.",
    icon: "Database",
    inputs: [port("host-list", "in", "Hosts")],
    outputs: [out("host-list", "out", "Resolved hosts")],
    params: [
      num("threads", "Threads", 50, undefined, { max: 200 }),
      num("timeout", "Timeout (s)", 60),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "active",
    exampleOutput: ["api.example.com"],
  }),

  def({
    type: "httpx",
    label: "httpx",
    category: "Web Discovery",
    description:
      "Probe liveness, status codes, titles, tech and redirects at scale.",
    icon: "Globe",
    inputs: [port("host-list", "in", "Hosts")],
    outputs: [out("http-response-list", "out", "Responses")],
    params: [
      num("threads", "Threads", 50, undefined, { max: 200 }),
      num("rateLimit", "Rate limit (req/s)", 50, undefined, { max: 1000 }),
      text(
        "statusCodes",
        "Accepted status codes",
        "200,201,204,301,302,307,308,401,403",
      ),
      num("timeout", "Per-request timeout (s)", 10, undefined, { max: 120 }),
      bool("followRedirects", "Follow redirects", true),
    ],
    risk: "active",
    exampleOutput: [
      {
        url: "https://api.example.com",
        status: 200,
        title: "API",
        tech: ["nginx"],
        contentLength: 1234,
      },
    ],
  }),
  def({
    type: "katana",
    label: "Katana",
    category: "Web Discovery",
    description: "Next-gen crawling with JS parsing and scope awareness.",
    icon: "ScanSearch",
    inputs: [port("url-list", "in", "Seed URLs")],
    outputs: [out("url-list", "out", "Discovered URLs")],
    params: [
      num("depth", "Crawl depth", 2, undefined, { min: 1, max: 10 }),
      num("maxUrls", "Max URLs per seed", 200, undefined, { max: 5000 }),
      bool("jsCrawl", "Parse JavaScript", true),
      num("timeout", "Timeout per seed (s)", 120, undefined, { max: 1800 }),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "active",
    exampleOutput: ["https://app.example.com/api/v1/users"],
  }),
  def({
    type: "gau",
    label: "gau",
    category: "Web Discovery",
    description: "Fetch known URLs from Wayback, Common Crawl and OTX.",
    icon: "Archive",
    inputs: [port("target-list", "in", "Domains")],
    outputs: [out("url-list", "out", "Known URLs")],
    params: [
      bool("includeSubs", "Include subdomains", true),
      num("maxUrls", "Max URLs", 1000, undefined, { max: 20000 }),
      num("timeout", "Timeout (s)", 90),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "active",
    exampleOutput: ["https://example.com/old/export.php"],
  }),
  def({
    type: "waybackurls",
    label: "waybackurls",
    category: "Web Discovery",
    description: "Pull historical URLs from the Wayback Machine.",
    icon: "History",
    inputs: [port("target-list", "in", "Domains")],
    outputs: [out("url-list", "out", "URLs")],
    params: [
      num("maxUrls", "Max URLs", 1000, undefined, { max: 20000 }),
      num("timeout", "Timeout (s)", 90),
    ],
    risk: "active",
    exampleOutput: ["https://example.com/backup.zip"],
  }),
  def({
    type: "paramspider",
    label: "ParamSpider",
    category: "Web Discovery",
    description: "Mine historical URLs that carry query parameters.",
    icon: "Link2",
    inputs: [port("target-list", "in", "Domains")],
    outputs: [out("url-list", "out", "Parameterized URLs")],
    params: [
      num("maxUrls", "Max URLs", 500, undefined, { max: 10000 }),
      num("timeout", "Timeout (s)", 120),
    ],
    risk: "active",
    exampleOutput: ["https://example.com/search?q=test"],
  }),

  def({
    type: "linkfinder",
    label: "LinkFinder",
    category: "Signal Extraction",
    description:
      "Extract endpoints and secrets from JavaScript using scope-guarded fetches.",
    icon: "Braces",
    inputs: [port("url-list", "in", "URLs")],
    outputs: [out("signal-candidate-list", "out", "Candidates")],
    params: [
      num("maxUrls", "Max URLs", 50, undefined, { max: 500 }),
      num("concurrency", "Concurrency", 5, undefined, { min: 1, max: 20 }),
      bool("includeExternal", "Include external endpoints", false),
      bool(
        "interestingOnly",
        "Only interesting paths",
        true,
        "Keep admin/api/debug/token-like endpoints, drop static assets.",
      ),
      num("timeout", "Fetch timeout (s)", 15),
    ],
    risk: "active",
    exampleOutput: ["https://example.com/api/internal/admin"],
  }),
  def({
    type: "secret-scanner",
    label: "Secret Scanner",
    category: "Signal Extraction",
    description:
      "Regex + entropy scanning for API keys, tokens and private keys.",
    icon: "KeyRound",
    inputs: [port("http-response-list", "in", "Responses / URLs")],
    outputs: [out("signal-candidate-list", "out", "Secret candidates")],
    params: [
      select(
        "patternSet",
        "Pattern set",
        "balanced",
        ["balanced", "all", "cloud", "tokens"],
      ),
      num("maxResponses", "Max responses", 100, undefined, { max: 1000 }),
      num("concurrency", "Fetch concurrency", 5, undefined, { min: 1, max: 20 }),
      num("minEntropy", "Minimum entropy", 3.2, undefined, { max: 8 }),
      bool("fetchMissing", "Fetch bodies when absent", true),
    ],
    risk: "active",
    exampleOutput: [
      {
        signalType: "leaked-api-key",
        url: "https://example.com/app.js",
        match: "AKIA****",
      },
    ],
  }),
  def({
    type: "header-analyzer",
    label: "Header Analyzer",
    category: "Signal Extraction",
    description:
      "Detect CORS misconfig, version leaks and missing security headers.",
    icon: "ScanEye",
    inputs: [port("http-response-list", "in", "Responses")],
    outputs: [out("signal-candidate-list", "out", "Header signals")],
    params: [
      bool("reportCors", "Report CORS wildcard", true),
      bool("reportServerLeak", "Report server/version leak", true),
      bool("reportMissing", "Report missing headers", false),
      num("maxResponses", "Max responses", 200, undefined, { max: 1000 }),
    ],
    risk: "active",
    exampleOutput: [
      {
        signalType: "cors-wildcard",
        url: "https://api.example.com",
        detail: "Access-Control-Allow-Origin: *",
      },
    ],
  }),
  def({
    type: "ip-extractor",
    label: "Internal IP Extractor",
    category: "Signal Extraction",
    description:
      "Find RFC1918/internal IP addresses leaked in response bodies.",
    icon: "Fingerprint",
    inputs: [port("http-response-list", "in", "Responses")],
    outputs: [out("signal-candidate-list", "out", "IP candidates")],
    params: [
      bool("includeLoopback", "Include loopback", false),
      num("maxResponses", "Max responses", 100, undefined, { max: 1000 }),
      num("concurrency", "Fetch concurrency", 5, undefined, { min: 1, max: 20 }),
    ],
    risk: "active",
    exampleOutput: [
      {
        signalType: "internal-ip",
        url: "https://example.com/status",
        detail: "10.20.30.40",
      },
    ],
  }),

  def({
    type: "git-checker",
    label: ".git Checker",
    category: "Targeted Detector",
    description:
      "Probe exposed .git metadata with deterministic content checks.",
    icon: "FolderGit2",
    inputs: [port("url-list", "in", "Base URLs")],
    outputs: [out("signal-candidate-list", "out", "Git candidates")],
    params: [
      area("paths", "Paths", "/.git/HEAD\n/.git/config"),
      num("maxTargets", "Max hosts", 100, undefined, { max: 1000 }),
      num("concurrency", "Concurrency", 5, undefined, { min: 1, max: 20 }),
      num("timeout", "Timeout (s)", 10),
      bool("requireRef", "Require valid HEAD ref", true),
    ],
    risk: "active",
    exampleOutput: [
      {
        signalType: "exposed-git",
        target: "https://example.com/.git/HEAD",
        status: 200,
      },
    ],
  }),
  def({
    type: "env-checker",
    label: ".env Checker",
    category: "Targeted Detector",
    description:
      "Probe environment files and validate KEY=VALUE structure.",
    icon: "FileKey2",
    inputs: [port("url-list", "in", "Base URLs")],
    outputs: [out("signal-candidate-list", "out", "Env candidates")],
    params: [
      area(
        "paths",
        "Paths",
        "/.env\n/.env.local\n/.env.production\n/.env.backup",
      ),
      num("maxTargets", "Max hosts", 100, undefined, { max: 1000 }),
      num("concurrency", "Concurrency", 5, undefined, { min: 1, max: 20 }),
      num("timeout", "Timeout (s)", 10),
    ],
    risk: "active",
    exampleOutput: [
      { signalType: "exposed-env", target: "https://example.com/.env" },
    ],
  }),
  def({
    type: "backup-checker",
    label: "Backup Checker",
    category: "Targeted Detector",
    description:
      "Probe common archive/backup filenames with content-type checks.",
    icon: "FileArchive",
    inputs: [port("url-list", "in", "Base URLs")],
    outputs: [out("signal-candidate-list", "out", "Backup candidates")],
    params: [
      area(
        "paths",
        "Paths",
        "/backup.zip\n/www.zip\n/site.tar.gz\n/db.sql\n/index.php.bak\n/config.php~",
      ),
      num("maxTargets", "Max hosts", 100, undefined, { max: 1000 }),
      num("concurrency", "Concurrency", 5, undefined, { min: 1, max: 20 }),
      num("timeout", "Timeout (s)", 10),
    ],
    risk: "active",
    exampleOutput: [
      {
        signalType: "exposed-backup",
        target: "https://example.com/backup.zip",
      },
    ],
  }),
  def({
    type: "path-prober",
    label: "Custom Path Prober",
    category: "Targeted Detector",
    description:
      "Probe any list of sensitive paths with configurable validation.",
    icon: "FileSearch",
    inputs: [port("url-list", "in", "Base URLs")],
    outputs: [out("signal-candidate-list", "out", "Candidates")],
    params: [
      area("paths", "Paths", "/.well-known/security.txt"),
      select(
        "signalType",
        "Signal label",
        "sensitive-path",
        ["sensitive-path", "exposed-git", "exposed-env", "exposed-backup", "config-file"],
      ),
      num("maxTargets", "Max hosts", 100, undefined, { max: 1000 }),
      num("concurrency", "Concurrency", 5, undefined, { min: 1, max: 20 }),
      num("timeout", "Timeout (s)", 10),
    ],
    risk: "active",
    exampleOutput: [
      { signalType: "sensitive-path", target: "https://example.com/path" },
    ],
  }),

  def({
    type: "soft404-baseline",
    label: "Soft-404 Baseline",
    category: "Verification",
    description:
      "Fetch random paths per host and fingerprint wildcard responses.",
    icon: "Layers",
    inputs: [port("signal-candidate-list", "in", "Candidates")],
    outputs: [out("signal-candidate-list", "out", "With baseline")],
    params: [
      num("probesPerHost", "Probes per host", 2, undefined, {
        min: 1,
        max: 5,
      }),
      num("maxHosts", "Max hosts", 50, undefined, { max: 500 }),
      num("concurrency", "Concurrency", 4, undefined, { min: 1, max: 20 }),
      num("timeout", "Timeout (s)", 10),
    ],
    risk: "active",
    exampleOutput: { baselineStatus: 200, bodyHash: "sha256:..." },
  }),
  def({
    type: "diff-comparator",
    label: "Diff Comparator",
    category: "Verification",
    description:
      "Compare candidates to baseline via SimHash body similarity, headers and length.",
    icon: "Diff",
    inputs: [port("signal-candidate-list", "in", "Candidates")],
    outputs: [out("signal-candidate-list", "out", "Differentials")],
    params: [
      num("similarityThreshold", "Body similarity threshold", 0.92, undefined, {
        min: 0.5,
        max: 1,
        step: 0.01,
      }),
      num("lengthDeltaThreshold", "Length delta threshold", 0.05, undefined, {
        min: 0,
        max: 1,
      }),
      num("headerThreshold", "Header similarity threshold", 0.9, undefined, {
        min: 0.5,
        max: 1,
      }),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: {
      verifierStatus: "distinct",
      baselineDiff: 0.37,
      soft404: false,
    },
  }),
  def({
    type: "git-content-verifier",
    label: ".git Content Verifier",
    category: "Verification",
    description:
      "Confirm real Git metadata by validating HEAD ref and config structure.",
    icon: "GitBranch",
    inputs: [port("signal-candidate-list", "in", "Git candidates")],
    outputs: [out("signal-candidate-list", "out", "Verified candidates")],
    params: [
      num("maxCandidates", "Max candidates", 50, undefined, { max: 500 }),
      bool("fetchConfig", "Fetch .git/config", true),
    ],
    risk: "active",
    exampleOutput: { verifierStatus: "verified-content", valid: true },
  }),
  def({
    type: "secret-live-checker",
    label: "Secret Verifier",
    category: "Verification",
    description:
      "Validate key format, entropy and (optionally) liveness without logging secrets.",
    icon: "BadgeCheck",
    inputs: [port("signal-candidate-list", "in", "Secret candidates")],
    outputs: [out("signal-candidate-list", "out", "Validated secrets")],
    params: [
      bool(
        "liveCheck",
        "Perform live provider check",
        false,
        "Calls the provider API with the discovered key. Disabled by default.",
      ),
      num("minEntropy", "Minimum entropy", 3.5, undefined, { max: 8 }),
      num("maxCandidates", "Max candidates", 50, undefined, { max: 500 }),
    ],
    risk: "active",
    exampleOutput: { verifierStatus: "verified-format", valid: true },
  }),
  def({
    type: "ip-verifier",
    label: "Internal IP Verifier",
    category: "Verification",
    description:
      "Distinguish internal IP disclosure from public IPs and boilerplate.",
    icon: "ShieldAlert",
    inputs: [port("signal-candidate-list", "in", "IP candidates")],
    outputs: [out("signal-candidate-list", "out", "Validated IPs")],
    params: [
      num("maxCandidates", "Max candidates", 100, undefined, { max: 1000 }),
      bool("requirePrivate", "Require RFC1918/CGNAT", true),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: { verifierStatus: "verified-ip", valid: true },
  }),
  def({
    type: "scoring-engine",
    label: "Scoring Engine",
    category: "Verification",
    description:
      "Weighted deterministic score. Only candidates above threshold become Verified.",
    icon: "Gauge",
    inputs: [port("signal-candidate-list", "in", "Candidates")],
    outputs: [
      out("finding-list", "verified", "Verified"),
      out("finding-list", "review", "Review queue"),
    ],
    params: [
      num("threshold", "Verified threshold", 0.85, undefined, {
        min: 0,
        max: 1,
      }),
      bool("markKnownFp", "Apply known-FP memory", true),
      num("knownFpPenalty", "Known-FP penalty", 0.45, undefined, {
        min: 0,
        max: 1,
      }),
      bool(
        "includeGenericEndpoints",
        "Include generic endpoints",
        false,
        "Do not create findings for plain discovered endpoints.",
      ),
    ],
    risk: "safe",
    requiresScope: false,
    exampleOutput: {
      state: "verified",
      score: 0.93,
      breakdown: { deterministic: 0.4, differential: 0.25 },
    },
  }),

  def({
    type: "nuclei",
    label: "Nuclei",
    category: "Vuln Scanning",
    description:
      "Template-based vulnerability scanning with JSONL result ingestion.",
    icon: "Bug",
    inputs: [port("url-list", "in", "Targets")],
    outputs: [out("finding-list", "out", "Template matches")],
    params: [
      text("severity", "Severities", "low,medium,high,critical"),
      text("tags", "Tags", "", "Comma-separated template tags."),
      num("rateLimit", "Rate limit (req/s)", 50, undefined, { max: 500 }),
      num("timeout", "Timeout (s)", 300, undefined, { max: 3600 }),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "intrusive",
    exampleOutput: [
      {
        template: "cve-2021-41773",
        matchedAt: "https://example.com/cgi-bin/.%2e/",
        severity: "critical",
      },
    ],
  }),
  def({
    type: "ffuf",
    label: "ffuf",
    category: "Vuln Scanning",
    description: "Fast content discovery with response filtering.",
    icon: "ListFilter",
    inputs: [port("url-list", "in", "Base URLs")],
    outputs: [out("url-list", "out", "Discovered paths")],
    params: [
      text(
        "wordlist",
        "Wordlist",
        "/usr/share/wordlists/dirb/common.txt",
      ),
      num("rateLimit", "Rate limit (req/s)", 50, undefined, { max: 1000 }),
      num("maxUrls", "Max seeds", 20, undefined, { max: 200 }),
      num("timeout", "Timeout per seed (s)", 120),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "intrusive",
    exampleOutput: ["https://example.com/admin"],
  }),
  def({
    type: "gobuster",
    label: "Gobuster",
    category: "Vuln Scanning",
    description: "Directory/file brute forcing with status filtering.",
    icon: "FolderSearch",
    inputs: [port("url-list", "in", "Base URLs")],
    outputs: [out("url-list", "out", "Found paths")],
    params: [
      text("wordlist", "Wordlist", "/usr/share/wordlists/dirb/common.txt"),
      num("threads", "Threads", 20, undefined, { max: 200 }),
      num("maxUrls", "Max seeds", 20, undefined, { max: 200 }),
      num("timeout", "Timeout per seed (s)", 120),
    ],
    risk: "intrusive",
    exampleOutput: ["https://example.com/admin/"],
  }),
  def({
    type: "nmap",
    label: "Nmap",
    category: "Vuln Scanning",
    description: "Port and service discovery on in-scope hosts.",
    icon: "ScanLine",
    inputs: [port("host-list", "in", "Hosts")],
    outputs: [out("signal-candidate-list", "out", "Open ports")],
    params: [
      text("ports", "Ports", "80,443,8080,8443"),
      bool("serviceDetect", "Service detection", true),
      num("timeout", "Timeout (s)", 300),
    ],
    risk: "intrusive",
    exampleOutput: [
      { signalType: "open-port", host: "example.com", port: 443 },
    ],
  }),

  def({
    type: "sqlmap",
    label: "sqlmap",
    category: "Exploitation",
    description:
      "SQL injection confirmation. Always requires human approval first.",
    icon: "Terminal",
    inputs: [port("url-list", "in", "Candidate URLs")],
    outputs: [out("finding-list", "out", "Injections")],
    params: [
      num("level", "Level", 1, undefined, { min: 1, max: 5 }),
      num("risk", "Risk", 1, undefined, { min: 1, max: 3 }),
      bool("batch", "Batch mode", true),
      num("timeout", "Timeout (s)", 600),
      text("extraArgs", "Extra flags", ""),
    ],
    risk: "exploit",
    requiresApproval: true,
    exampleOutput: [
      {
        template: "sql-injection",
        matchedAt: "https://example.com/item?id=1",
        severity: "high",
      },
    ],
  }),
];

export const BUILTIN_MAP = new Map(
  BUILTIN_NODES.map((definition) => [definition.type, definition]),
);

export function getBuiltinDefinition(
  type: string,
): NodeDefinition | undefined {
  return BUILTIN_MAP.get(type);
}

export const TEMPLATE_ICONS = [
  "Radar",
  "Crosshair",
  "ShieldCheck",
  "KeyRound",
  "FolderGit2",
  "Workflow",
];

export function buildPortIndex(): Map<
  string,
  {
    inputs: Map<string, PortDef>;
    outputs: Map<string, PortDef>;
  }
> {
  const index = new Map<
    string,
    { inputs: Map<string, PortDef>; outputs: Map<string, PortDef> }
  >();
  for (const definition of BUILTIN_NODES) {
    index.set(definition.type, {
      inputs: new Map(definition.inputs.map((p) => [p.id, p])),
      outputs: new Map(definition.outputs.map((p) => [p.id, p])),
    });
  }
  return index;
}
