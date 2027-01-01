// The machine-readable description of the API, at /api/v1/openapi.json. Tools such as Postman, Make and n8n can import it.
const str = { type: "string" },
  bool = { type: "boolean" },
  list = { type: "array", items: str };
const query = (name, description, schema = str) => ({ name, in: "query", description, schema });
const LEAD = {
  id: str,
  company: str,
  status: str,
  priority: str,
  grade: str,
  score: { type: "integer" },
  score_reasons: list,
  suggested_gift: str,
  occasion: str,
  why_it_matters: str,
  employees: { type: ["integer", "null"] },
  employees_source: str,
  loss_reason: str,
  contact_checked_at: { type: ["string", "null"] },
  estimated_quantity: { type: ["integer", "null"] },
  website: str,
  news: list,
  public_people: list,
  public_emails: list,
  public_phones: list,
  contact_sources: list,
  contacts_checked_at: { type: ["string", "null"] },
  type: str,
  size: str,
  ask_for: str,
  signals: list,
  reason: str,
  headline: str,
  source: str,
  source_url: str,
  signal_date: { type: ["string", "null"] },
  places: list,
  not_open_yet: bool,
  find_contact_url: str,
  follow_up: { type: ["string", "null"] },
  active: bool,
  first_seen: str,
  updated_at: str,
  opening_line: str,
  phone: str,
  email: str,
  contact_linkedin: str,
  notes: str,
  contact_name: str,
  contact_job_title: str,
  owner: str,
  order_value: { type: ["integer", "null"] },
  stock_held: { type: ["integer", "null"] },
  team_notes: str,
};
const paging = [
  query("page", "Page number, from 1", { type: "integer" }),
  query("per_page", "1 to 1000. 100 if left out", { type: "integer" }),
  query("format", "csv for a spreadsheet file", { type: "string", enum: ["json", "csv"] }),
  query("search", "Words to look for"),
];
const read = (summary, parameters, item = { type: "object" }) => ({
  get: {
    summary,
    parameters: [...parameters, ...paging],
    responses: {
      200: {
        description: "A page of results. next_page is null on the last page.",
        content: {
          "application/json": {
            schema: {
              type: "object",
              properties: {
                data: { type: "array", items: item },
                page: { type: "integer" },
                per_page: { type: "integer" },
                total: { type: "integer" },
                next_page: { type: ["integer", "null"] },
                data_updated: str,
              },
            },
          },
        },
      },
      401: { description: "The key is missing or wrong" },
    },
  },
});
const id = { name: "id", in: "path", required: true, schema: str },
  lead = { "application/json": { schema: { $ref: "#/components/schemas/Lead" } } };
const since = query("updated_since", "Only what changed since this time, such as 2026-12-25T00:00:00Z", {
  type: "string",
  format: "date-time",
});

export const openapi = (origin) => ({
  openapi: "3.1.0",
  info: {
    title: "Buying signals",
    version: "1.0.0",
    description: "Companies with buying signals, events and people met. Create a key in the app under Settings.",
  },
  servers: [{ url: origin + "/api/v1" }],
  security: [{ key: [] }, { bearer: [] }],
  paths: {
    "/me": { get: { summary: "Check that a key works", responses: { 200: { description: "What the key may do" } } } },
    "/leads": read(
      "List companies, most recently changed first",
      [
        since,
        query("status", "Such as To review, Contacted or Won"),
        query("grade", "Hot, Warm or Cold"),
        query("priority", "The same as the grade: A, B or C"),
        query("signal", "Such as New office"),
        query("place", "Such as Chennai"),
        query("type", "Such as Hospitals and health"),
        query("has_contact", "true for companies with a phone or email", bool),
        query("include_inactive", "true to add unreviewed companies that left the news", bool),
      ],
      { $ref: "#/components/schemas/Lead" },
    ),
    "/leads/{id}": {
      get: {
        summary: "One company",
        parameters: [id],
        responses: { 200: { description: "The company", content: lead }, 404: { description: "Not found" } },
      },
      patch: {
        summary: "Change a company's status",
        parameters: [id],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: {
                    type: "string",
                    enum: ["To review", "Contacted", "Replied", "Meeting", "Quoted", "Won", "Lost", "Skipped"],
                  },
                  loss_reason: str,
                },
              },
            },
          },
        },
        responses: {
          200: { description: "The changed company", content: lead },
          403: { description: "The key can only read" },
        },
      },
    },
    "/events": read("List upcoming events", [
      query("city", "Such as Bengaluru"),
      query("status", "To decide, Going, Contacted or Skipped"),
      query("include_past", "true to add past events", bool),
    ]),
    "/people": read("List people met at events. The key must be allowed to read contact details", [since]),
    "/messages": {
      ...read(
        "List WhatsApp messages in both directions, most recently changed first. The key must be allowed to read contact details",
        [
          since,
          query("phone", "Such as 919876543210"),
          query("lead_id", "Messages of one company"),
          query("direction", "in or out"),
        ],
      ),
      post: {
        summary:
          "Send a WhatsApp message. The key must be allowed to send. A free text is accepted for 24 hours after the person last wrote. After that send an approved template",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  to: { type: "string", description: "Phone number. Not needed with lead_id" },
                  lead_id: str,
                  text: str,
                  template: { type: "string", description: "Name of an approved template" },
                  language: { type: "string", description: "Such as en" },
                  values: { type: "array", items: str, description: "One value for each blank of the template" },
                  agreed: {
                    type: "boolean",
                    description:
                      "true if this person agreed to get WhatsApp messages from you. Needed when they have never written",
                  },
                },
              },
            },
          },
        },
        responses: {
          201: { description: "The message that was sent" },
          400: { description: "Something is missing" },
          403: { description: "The key may not send" },
          409: { description: "WhatsApp's rules do not allow it now" },
          502: { description: "WhatsApp did not take it" },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      key: { type: "apiKey", in: "header", name: "X-API-Key" },
      bearer: { type: "http", scheme: "bearer" },
    },
    schemas: { Lead: { type: "object", properties: LEAD } },
  },
});
