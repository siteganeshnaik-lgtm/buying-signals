// Who may do what. The admin password always allows everything. Every other person has a user type, and the admin can switch single rights on or off for one person.
export const EVERY = {
  all: "See every lead, not only the ones they own",
  contacts: "See contact details and notes",
  money: "See order values and budgets",
  status: "Change the stage and the follow-up date",
  edit: "Edit contacts, order details and notes",
  assign: "Choose who owns a lead",
  add: "Add and import leads",
  crm: "Send leads to the CRM",
  export: "Download and share lists",
  remove: "Delete a person or company and never contact them again",
  chat: "Read and send WhatsApp messages, which can cost money",
  ai: "Use the AI helper",
  events: "Work on events, people met and the team list",
  report: "See results and reports",
  audit: "See the audit log",
  people: "Make and change sign-ins of user types below their own",
};
const but = (...not) => Object.keys(EVERY).filter((r) => !not.includes(r));
/** From the top of the hierarchy to the bottom. The admin can change, add, move and remove them. */
export const TYPES = [
  { id: "manager", name: "Manager", rights: but() },
  { id: "staff", name: "Staff", rights: but("audit", "people") },
  { id: "partner", name: "Partner", rights: but("audit", "people") },
  { id: "caller", name: "Caller", rights: ["contacts", "status", "edit", "chat", "ai"] },
  { id: "viewer", name: "Viewer", rights: ["all", "report"] },
];
/** People who use the shared password. They have no proven name, so they cannot be limited to their own leads. */
export const SHARED = { id: "shared", name: "Shared password", rights: but("audit", "people") };
/** A person whose type is gone may do nothing until the admin chooses another one. */
export const typeOf = (types, role) =>
  types.find((t) => t.id === String(role).toLowerCase()) || { id: "", name: "No user type", rights: [] };
export function rights(type, own, admin) {
  if (admin) return new Set(Object.keys(EVERY));
  const set = new Set(type.rights.filter((r) => r in EVERY));
  for (const [r, on] of Object.entries(own || {})) on ? set.add(r) : set.delete(r);
  return set;
}
