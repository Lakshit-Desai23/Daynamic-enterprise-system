export type FieldType =
  | 'text'
  | 'textarea'
  | 'email'
  | 'phone'
  | 'number'
  | 'currency'
  | 'boolean'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'datetime'
  | 'time'
  | 'url'
  | 'file'
  | 'image'
  | 'signature'
  | 'location'
  | 'user'
  | 'relation';
export type BadgeColor = 'gray' | 'green' | 'blue' | 'amber' | 'red' | 'purple' | 'teal' | 'pink';
/** How a model's records are listed in the app. */
export type Screen = {
  layout: 'table' | 'cards' | 'kanban' | 'calendar';
  visible: string[];
  /** Kanban: the select field whose options are the columns. */
  board?: string;
  /** Calendar: the date or date-and-time field that places records on days. */
  dateField?: string;
  /** Order when the screen opens. */
  sort?: { field: string; direction: 'asc' | 'desc' };
  /** Filter when the screen opens: a select field and one of its options. */
  filter?: { field: string; value: string };
  /** Table: rows grouped under headings by this field. */
  groupBy?: string;
  /** Table: a total row for number and amount columns. */
  totals?: boolean;
  /** A select field whose option colour marks each row or card. */
  rowColor?: string;
  /** Cards and board: which fields make the card's picture, title, subtitle and badge. */
  card?: {
    title?: string;
    subtitle?: string;
    badge?: string;
    image?: string;
    size?: 'small' | 'medium' | 'large';
    /** Field names shown next to values on the card; false shows values alone. */
    labels?: boolean;
  };
  /** Table: row height, stripes and wrapped text. */
  table?: { density?: 'compact' | 'comfortable' | 'spacious'; striped?: boolean; wrap?: boolean };
};
export type Operand = { field: string } | { value: string | number | boolean | null };
export type Formula = {
  operator:
    | 'add'
    | 'subtract'
    | 'multiply'
    | 'divide'
    | 'percentage'
    | 'concat'
    | 'uppercase'
    | 'lowercase'
    | 'days_between'
    | 'coalesce';
  operands: Operand[];
  decimals?: number;
};
export type Rollup = {
  model: string;
  relation: string;
  operation: 'sum' | 'count';
  field?: string;
  filter?: { field: string; value: string };
};
export type Field = {
  id: string;
  name: string;
  type: FieldType;
  required: boolean;
  unique?: boolean;
  options?: string[];
  /** Select and multi-select: a badge colour for each option. */
  optionColors?: Record<string, BadgeColor>;
  relation?: string;
  formula?: Formula;
  rollup?: Rollup;
  minimum?: number;
  maximum?: number;
  showWhen?: Condition;
  /** Short guidance under the input. */
  help?: string;
  /** Example text inside an empty input. */
  placeholder?: string;
  /**
   * Value of a new record when none is given: a fixed value, or $today for date fields and $me
   * for team-member fields.
   */
  defaultValue?: string | number | boolean;
  /** 'full' spans the whole form row. */
  width?: 'full';
};
export type RecordRule = {
  id: string;
  left: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte';
  rightField?: string;
  value?: string | number | boolean;
  message: string;
  when?: { field: string; value: string | number | boolean };
};
export type ReferenceLock = { relation: string; field: string; states: string[] };
export type Model = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  fields: Field[];
  screen: Screen;
  rules?: RecordRule[];
  lockedWhen?: { field: string; states: string[] };
  referenceLocks?: ReferenceLock[];
  uniqueTogether?: string[][];
  form?: {
    order: string[];
    help?: string;
    /** Fields per row on wide screens (default 2). */
    columns?: 1 | 2 | 3;
    /** Headings placed before a field, such as "Contact details". */
    sections?: { title: string; start: string }[];
    related?: { model: string; relation: string; title: string }[];
    /**
     * The form as designed in the form designer: tabs of sections, each with its own number of
     * columns and fields that may span several columns. Fields left out follow at the end.
     */
    design?: FormDesign;
  };
  attachments?: boolean;
};
export type FormDesign = {
  tabs: {
    title: string;
    sections: { title?: string; columns: 1 | 2 | 3 | 4; fields: { id: string; span?: number }[] }[];
  }[];
};
export type Permission = {
  model: string;
  read: boolean;
  create: boolean;
  update: boolean;
  delete: boolean;
  /**
   * Limits the role to some records: 'user' = the user field names the person (own records),
   * 'branch' = the field equals the branch of the person's membership.
   */
  scope?: { field: string; match: 'user' | 'branch' };
  /** Per-field limits: 'hidden' fields are never sent to the role; 'readonly' ones are shown only. */
  fields?: Record<string, 'hidden' | 'readonly'>;
};
export type Role = { id: string; name: string; permissions: Permission[] };
export type Condition = {
  field: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'not_empty';
  value: string;
};
export type Transition = {
  id: string;
  name: string;
  from: string;
  to: string;
  roles: string[];
  condition?: Condition;
  conditions?: { mode: 'all' | 'any'; items: Condition[] };
  approvals?: number;
  action?: { field: string; value: string };
};
export type Workflow = {
  id: string;
  name: string;
  model: string;
  field: string;
  initial: string;
  enabled: boolean;
  transitions: Transition[];
  /** Where each state sits on the workflow map, when it was arranged by hand. */
  layout?: Record<string, { x: number; y: number }>;
};
export type AutomationAction =
  | { type: 'update'; field: string; value: string; source?: string }
  | { type: 'notify'; role: string; title: string; message: string }
  /**
   * An email to everyone with a role ("role:<id>") or to the address in an email field of the
   * record ("field:<id>"). Recorded in the email outbox; no mail server is contacted yet.
   */
  | { type: 'email'; to: string; subject: string; message: string }
  /** Runs a workflow step as the automation's role, e.g. to move a record on after a delay. */
  | { type: 'transition'; workflow: string; transition: string }
  | {
      type: 'whatsapp';
      phoneField: string;
      consentField: string;
      template: string;
      language: string;
      parameters: string[];
    };
export type Automation = {
  id: string;
  name: string;
  model: string;
  enabled: boolean;
  trigger: 'created' | 'updated' | 'transition' | 'schedule' | 'state_age';
  runAs: string;
  condition?: Condition;
  schedule?: { minutes: number; startsAt: string };
  /** For state_age: runs once each time a record has stayed in a workflow state this long. */
  age?: { workflow: string; state: string; minutes: number };
  actions: AutomationAction[];
};
export type DashboardWidget = {
  id: string;
  kind: 'metric' | 'chart' | 'list' | 'text' | 'table' | 'button';
  title: string;
  model?: string;
  metric?: 'count' | 'sum' | 'avg' | 'min' | 'max';
  field?: string;
  group?: string;
  text?: string;
  filter?: Condition;
  /** Place on a canvas page: column (0–11), row, width in columns and height in rows. */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  chart?: 'bar' | 'hbar' | 'line' | 'donut';
  period?: 'day' | 'week' | 'month' | 'quarter' | 'year';
  /** Only records whose date field falls in a named range that moves with the calendar. */
  dateField?: string;
  range?: 'this-month' | 'last-month' | 'last-3-months' | 'this-year' | 'last-year';
  /** A goal for a metric, shown as progress. */
  target?: number;
  /** Fields a table shows, how many rows and in which order. */
  columns?: string[];
  limit?: number;
  sort?: { field: string; direction: 'asc' | 'desc' };
  /** What a button does: add a record, open a form's list, or open another page. */
  action?: { type: 'create' | 'open' | 'page'; model?: string; page?: string };
  tone?: 'primary' | 'secondary';
};
export type AppPage = {
  id: string;
  name: string;
  roles: string[];
  layout: 'grid' | 'stack' | 'canvas';
  widgets: DashboardWidget[];
};
export type ValueMapping = {
  field: string;
  source?: string;
  value?: string | number | boolean | null;
  operation?: 'set' | 'add' | 'subtract';
};
export type RecordAction = {
  id: string;
  name: string;
  model: string;
  roles: string[];
  condition?: Condition;
  trigger?: 'manual' | 'created' | 'updated' | 'transition';
  steps: (
    | { type: 'update'; values: ValueMapping[] }
    | { type: 'create'; model: string; relation: string; values: ValueMapping[] }
    | { type: 'update_related'; model: string; relation: string; values: ValueMapping[] }
  )[];
};
/** A printable document for one record: invoice, quotation, receipt, cost sheet. */
export type DocumentTemplate = {
  id: string;
  name: string;
  model: string;
  roles: string[];
  /** Printed heading, such as TAX INVOICE. */
  title: string;
  /** Field printed as the document number. */
  number?: string;
  /** Date field printed as the document date. */
  date?: string;
  /** The other party (customer, supplier, buyer) through a relationship field. */
  party?: { relation: string; title?: string; fields: string[] };
  /** A second related record printed in its own box, such as the pay period of a salary slip. */
  reference?: { relation: string; title?: string; fields: string[] };
  details: string[];
  /** Child records printed as a table, such as invoice lines. */
  lines?: { model: string; relation: string; columns: string[] };
  totals: string[];
  /**
   * Printed at the bottom. {field}, {party.field}, {reference.field} and {company} are replaced
   * by the printed values, so the text can be a letter.
   */
  terms?: string;
  /** Only records matching this condition can be printed, such as status not Draft. */
  condition?: Condition;
  /** Heading and rule colour as #rrggbb; the default is the studio green. */
  accent?: string;
};
/** The app's menu: order, hidden forms, icons and the screen that opens first. */
export type AppMenu = {
  order?: string[];
  hidden?: string[];
  icons?: Record<string, string>;
  /** 'page:<id>' or 'model:<id>'. */
  home?: string;
  /**
   * The side menu arranged by hand: named groups of 'model:<id>' and 'page:<id>' entries.
   * When set it replaces the module groups and the order above.
   */
  groups?: { name: string; items: string[] }[];
};
export type LayoutLink = { label: string; url: string };
/** The app's frame: top bar, side menu and footer, as designed in the layout designer. */
export type AppLayout = {
  header?: {
    style?: 'light' | 'brand' | 'dark';
    /** What the top bar shows, left to right. */
    items?: ('title' | 'search' | 'links' | 'setup' | 'bell')[];
    title?: string;
    links?: LayoutLink[];
  };
  sidebar?: {
    width?: 'narrow' | 'normal' | 'wide';
    /** Group headings in the menu. */
    labels?: boolean;
    /** The signed-in person's card at the bottom. */
    account?: boolean;
    /** A short line at the bottom, such as a support number. */
    note?: string;
  };
  footer?: {
    show?: boolean;
    /** {year} and {app} are filled in. */
    text?: string;
    links?: LayoutLink[];
    align?: 'left' | 'center' | 'right' | 'split';
  };
};
export type Definition = {
  menu?: AppMenu;
  layout?: AppLayout;
  documents?: DocumentTemplate[];
  pages?: AppPage[];
  recordActions?: RecordAction[];
  onboarding?: {
    title: string;
    steps: { id: string; title: string; description: string; model?: string }[];
  };
  workspaceKind?: 'client' | 'pack-editor';
  modules?: {
    id: string;
    name: string;
    description: string;
    models: string[];
    requires: string[];
  }[];
  packSource?: { id: string; revision: number };
  version: 1;
  id: string;
  name: string;
  description: string;
  revision: number;
  theme: {
    primary: string;
    radius: number;
    density: 'comfortable' | 'compact';
    font: 'sans' | 'serif' | 'indic' | 'rounded' | 'geometric' | 'mono';
    navigation: 'sidebar' | 'top';
    /** Light, dark, or following the person's device setting. */
    mode?: 'light' | 'dark' | 'auto';
    /** Colour of the side menu. */
    sidebar?: 'light' | 'dark' | 'brand';
    /** Company logo as a PNG, JPEG or WebP data URL (at most about 150 KB). */
    logo?: string;
    /** Line under the app name, such as the company's slogan. */
    tagline?: string;
    /** Welcome text on the sign-in page of an exported app. */
    loginMessage?: string;
  };
  models: Model[];
  workflows: Workflow[];
  roles: Role[];
  automations?: Automation[];
  businessPacks?: {
    id: string;
    version: string;
    namespace: string;
    modules: string[];
    models: string[];
    moduleModels?: Record<string, string[]>;
  }[];
};
export type RecordRow = {
  id: string;
  model: string;
  values: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
