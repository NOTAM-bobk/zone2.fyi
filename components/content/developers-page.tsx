import Link from "next/link";
import { ArrowRight, Code2, KeyRound } from "lucide-react";
import { JsonLd } from "@/components/content/json-ld";
import { SITE_URL } from "@/lib/content/site";
import {
  API_DOCS_PATH,
  API_SCOPES,
  API_SCOPE_META,
  API_KEY_PREFIX,
  OAUTH_ACCESS_TOKEN_PREFIX,
} from "@/lib/public-api/scopes";

const BASE = `${SITE_URL}/api/v1`;

const QUICKSTART_CURL = `curl ${BASE}/me \\
  -H "Authorization: Bearer ${API_KEY_PREFIX}your_key_here"`;

const QUICKSTART_RESPONSE = `{
  "ok": true,
  "account": {
    "publicId": "Z2-ABCD1234",
    "displayName": "Sam Runner",
    "namePublic": true
  },
  "connections": {
    "intervals": true,
    "garmin": false,
    "fitbit": false,
    "strava": true
  },
  "token": { "kind": "api_key", "name": "Garmin watch face", "clientId": null },
  "scopes": ["profile:read", "activities:read", "wellness:read"]
}`;

const REGISTER_CURL = `curl -X POST ${SITE_URL}/api/oauth/register \\
  -H "Content-Type: application/json" \\
  -d '{
    "client_name": "Training Widget",
    "redirect_uris": ["https://widget.example.com/oauth/callback"],
    "description": "Shows the week on a custom dashboard."
  }'`;

const REGISTER_RESPONSE = `{
  "client_id": "z2c_...",
  "client_secret": "z2s_...",
  "client_id_issued_at": 1798329600,
  "client_secret_expires_at": 0,
  "client_name": "Training Widget",
  "redirect_uris": ["https://widget.example.com/oauth/callback"],
  "grant_types": ["authorization_code", "refresh_token"],
  "response_types": ["code"],
  "token_endpoint_auth_method": "client_secret_basic",
  "scope": "profile:read activities:read wellness:read"
}`;

const AUTHORIZE_URL = `https://zone2.fyi/oauth/authorize
  ?response_type=code
  &client_id=z2c_...
  &redirect_uri=https%3A%2F%2Fwidget.example.com%2Foauth%2Fcallback
  &scope=profile%3Aread+activities%3Aread
  &state=random_state
  &code_challenge=BASE64URL_SHA256_OF_VERIFIER
  &code_challenge_method=S256`;

const TOKEN_CURL = `curl -X POST ${SITE_URL}/api/oauth/token \\
  -u "z2c_...:z2s_..." \\
  -H "Content-Type: application/x-www-form-urlencoded" \\
  -d "grant_type=authorization_code" \\
  -d "code=AUTH_CODE" \\
  -d "redirect_uri=https://widget.example.com/oauth/callback" \\
  -d "code_verifier=YOUR_PKCE_VERIFIER"`;

const TOKEN_RESPONSE = `{
  "access_token": "${OAUTH_ACCESS_TOKEN_PREFIX}...",
  "token_type": "Bearer",
  "expires_in": 3600,
  "refresh_token": "z2r_...",
  "scope": "profile:read activities:read"
}`;

const REFRESH_CURL = `curl -X POST ${SITE_URL}/api/oauth/token \\
  -u "z2c_...:z2s_..." \\
  -d "grant_type=refresh_token" \\
  -d "refresh_token=z2r_..."`;

const ACTIVITIES_CURL = `curl "${BASE}/activities?oldest=2026-12-01&newest=2026-12-27&limit=2" \\
  -H "Authorization: Bearer z2k_..."`;

const ACTIVITIES_RESPONSE = `{
  "ok": true,
  "source": "intervals",
  "range": { "oldest": "2026-12-01", "newest": "2026-12-27" },
  "total": 14,
  "count": 2,
  "activities": [
    {
      "id": "i12345678",
      "name": "Zone 2 run",
      "type": "Run",
      "startDateLocal": "2026-12-26T07:10:00",
      "distanceMeters": 10240,
      "movingTimeSeconds": 3310,
      "averageHeartRate": 141,
      "trainingLoad": 62,
      "limited": false
    }
  ]
}`;

const WELLNESS_CURL = `curl "${BASE}/wellness?oldest=2026-12-20&newest=2026-12-27" \\
  -H "Authorization: Bearer z2k_..."`;

const WELLNESS_RESPONSE = `{
  "ok": true,
  "source": "intervals",
  "range": { "oldest": "2026-12-20", "newest": "2026-12-27" },
  "count": 8,
  "wellness": [
    {
      "date": "2026-12-27",
      "restingHeartRate": 48,
      "hrv": 74,
      "sleepSeconds": 27000,
      "sleepScore": 82,
      "steps": 11250,
      "weightKg": 70.4,
      "ctl": 58.2,
      "atl": 61.4,
      "rampRate": 3.1,
      "readiness": 78
    }
  ]
}`;

const ERROR_RESPONSE = `{
  "error": {
    "code": "insufficient_scope",
    "message": "This token does not have the activities:read scope."
  }
}`;

function CodeBlock({ label, code }: { label: string; code: string }) {
  return (
    <>
      <p className="dev-code-label">{label}</p>
      <pre className="dev-code">
        <code>{code}</code>
      </pre>
    </>
  );
}

/** Public developer documentation for the zone2.fyi API. */
export function DevelopersPage() {
  const meta = {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: "zone2.fyi Public API",
    description:
      "Use personal API keys or OAuth 2.0 to read profile, activities, and wellness data from zone2.fyi.",
    url: `${SITE_URL}${API_DOCS_PATH}`,
    author: { "@type": "Organization", name: "zone2.fyi", url: SITE_URL },
  };

  return (
    <main id="main" className="ed-main">
      <JsonLd data={meta} />
      <article>
        <header className="lp-container ed-article-head">
          <p className="ed-eyebrow">Public API</p>
          <h1 className="ed-article-title">Build on your training data.</h1>
          <p className="ed-article-dek">
            zone2.fyi has a public API so other apps, scripts, and widgets can
            read the athlete&apos;s own training data. Create a personal API key
            in Settings, or let a third-party app connect with OAuth 2.0.
          </p>
          <div className="ed-article-meta">
            <span>API version v1</span>
            <span>Updated December 27, 2026</span>
            <a href="/openapi.json">OpenAPI spec</a>
          </div>
          <div className="dev-actions">
            <Link href="/settings#api" className="ed-btn">
              <KeyRound aria-hidden="true" />
              Create an API key
            </Link>
            <Link href="/signup" className="ed-btn ed-btn-quiet">
              Create an account
            </Link>
            <a href="/openapi.json" className="ed-btn ed-btn-quiet">
              <Code2 aria-hidden="true" />
              OpenAPI 3.1
            </a>
          </div>
        </header>

        <div className="lp-container ed-article-grid">
          <aside className="ed-toc" aria-label="On this page">
            <p>On this page</p>
            <ol>
              <li>
                <a href="#start">Get started</a>
              </li>
              <li>
                <a href="#api-keys">Personal API keys</a>
              </li>
              <li>
                <a href="#oauth">OAuth for apps</a>
              </li>
              <li>
                <a href="#scopes">Scopes</a>
              </li>
              <li>
                <a href="#endpoints">Endpoints</a>
              </li>
              <li>
                <a href="#errors">Errors and limits</a>
              </li>
              <li>
                <a href="#openapi">OpenAPI and discovery</a>
              </li>
            </ol>
          </aside>

          <div className="ed-prose dev-prose">
            <div className="ed-takeaways">
              <p className="ed-box-label">At a glance</p>
              <ul>
                <li>Base URL: https://zone2.fyi/api/v1</li>
                <li>Auth header: Authorization: Bearer &lt;key or token&gt;</li>
                <li>Personal keys start with z2k_. OAuth access tokens start with z2a_.</li>
                <li>Read-only JSON, up to 120 requests per minute per token.</li>
                <li>OAuth 2.0 with PKCE S256 and dynamic client registration.</li>
              </ul>
            </div>

            <section id="start">
              <h2>Get started</h2>
              <p>
                Every request reads data for the account that owns the token.
                You never send an account ID: the server takes the identity
                from the key or access token. Responses are JSON. Errors use a
                small JSON object with a code and a plain message.
              </p>
              <CodeBlock label="Check your key" code={QUICKSTART_CURL} />
              <CodeBlock label="Response" code={QUICKSTART_RESPONSE} />
              <p>
                Browser apps can call the API too. Every v1 response allows any
                origin and accepts an <code>Authorization</code> header. Never
                put a key in client-side code that belongs to someone else.
              </p>
            </section>

            <section id="api-keys">
              <h2>Personal API keys</h2>
              <p>
                A personal key lets your own tools read your data. Open{" "}
                <Link href="/settings#api">Settings → API &amp; developers</Link>{" "}
                and choose <strong>Create key</strong>. Give it a name and pick
                only the scopes it needs.
              </p>
              <ul>
                <li>
                  Keys start with <code>z2k_</code>. The full key is shown once,
                  right after you create it.
                </li>
                <li>
                  zone2.fyi stores only a SHA-256 hash of the key. If you lose a
                  key, revoke it and create a new one.
                </li>
                <li>
                  A key stops working the moment you revoke it in Settings.
                </li>
                <li>
                  Send a key in the header:{" "}
                  <code>Authorization: Bearer z2k_...</code>.
                </li>
              </ul>
            </section>

            <section id="oauth">
              <h2>OAuth for third-party apps</h2>
              <p>
                If your app reads data for other zone2.fyi athletes, use OAuth
                2.0 instead of personal keys. Each athlete signs in on
                zone2.fyi, sees exactly what your app asks for, and can remove
                access at any time in Settings.
              </p>
              <div className="dev-steps">
                <div className="dev-step">
                  <h3>Register your app</h3>
                  <p>
                    Register once with the client name and redirect URIs.
                    Redirect URIs must use HTTPS, or HTTP on localhost for local
                    apps. Use <code>token_endpoint_auth_method: &quot;none&quot;</code>{" "}
                    only for public browser or native apps; PKCE is required
                    for every client.
                  </p>
                  <CodeBlock label="Register a client" code={REGISTER_CURL} />
                  <CodeBlock label="Response" code={REGISTER_RESPONSE} />
                </div>
                <div className="dev-step">
                  <h3>Send the athlete to zone2.fyi</h3>
                  <p>
                    Create a random PKCE verifier, hash it with SHA-256, and
                    base64url-encode it as the challenge. Open the authorize
                    URL in the browser. After the athlete allows access,
                    zone2.fyi redirects back with <code>code</code> and your{" "}
                    <code>state</code>.
                  </p>
                  <CodeBlock label="Authorize URL" code={AUTHORIZE_URL} />
                </div>
                <div className="dev-step">
                  <h3>Exchange the code for tokens</h3>
                  <p>
                    Send the code and the original verifier to the token
                    endpoint. Use HTTP Basic auth with{" "}
                    <code>client_id:client_secret</code>, or send{" "}
                    <code>client_id</code> and <code>client_secret</code> in the
                    form body. Public clients send <code>client_id</code> only.
                    Codes work once and expire after 5 minutes.
                  </p>
                  <CodeBlock label="Token exchange" code={TOKEN_CURL} />
                  <CodeBlock label="Response" code={TOKEN_RESPONSE} />
                </div>
                <div className="dev-step">
                  <h3>Refresh and revoke</h3>
                  <p>
                    Access tokens expire after 1 hour. Refresh tokens last 30
                    days and rotate on every use. Send the old refresh token and
                    store the new pair. To end a connection, post the token and{" "}
                    <code>token_type_hint</code> to the revoke endpoint with your
                    client credentials.
                  </p>
                  <CodeBlock label="Refresh" code={REFRESH_CURL} />
                  <p>
                    Revoke URL: <code>POST {SITE_URL}/api/oauth/revoke</code> with{" "}
                    <code>token</code>.
                  </p>
                </div>
              </div>
            </section>

            <section id="scopes">
              <h2>Scopes</h2>
              <p>
                Scopes limit what a key or app can read. A token with a missing
                scope gets a <code>403 insufficient_scope</code> response.
              </p>
              <div className="ed-table-wrap">
                <table className="ed-table">
                  <thead>
                    <tr>
                      <th>Scope</th>
                      <th>What it allows</th>
                    </tr>
                  </thead>
                  <tbody>
                    {API_SCOPES.map((scope) => (
                      <tr key={scope}>
                        <th scope="row">
                          <code>{scope}</code>
                        </th>
                        <td>{API_SCOPE_META[scope].description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                OAuth requests that leave out <code>scope</code> ask for{" "}
                <code>profile:read</code> only. Ask for the scopes you need so
                the consent screen stays clear.
              </p>
            </section>

            <section id="endpoints">
              <h2>Endpoints</h2>

              <h3>Get the current account</h3>
              <p className="dev-endpoint">
                <span className="dev-method">GET</span>
                <span className="dev-path">/api/v1/me</span>
                <span className="dev-scope">Any valid token</span>
              </p>
              <p>
                Returns the public profile, which data sources are connected,
                the token kind, and its scopes. Use it to check a key and to see
                which provider answers your activity or wellness requests.
              </p>

              <h3>List activities</h3>
              <p className="dev-endpoint">
                <span className="dev-method">GET</span>
                <span className="dev-path">/api/v1/activities</span>
                <span className="dev-scope">activities:read</span>
              </p>
              <p>
                Returns completed activities, newest first, from the connected
                source: intervals.icu first, then Garmin Connect, then Fitbit.
                The response names the source that answered.
              </p>
              <div className="ed-table-wrap">
                <table className="ed-table">
                  <thead>
                    <tr>
                      <th>Query</th>
                      <th>Use</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">
                        <code>oldest</code>
                      </th>
                      <td>
                        First local date, like <code>2026-12-01</code>. Defaults
                        to 29 days before <code>newest</code>.
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">
                        <code>newest</code>
                      </th>
                      <td>
                        Last local date. Defaults to today (UTC). The range can
                        be at most 366 days.
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">
                        <code>limit</code>
                      </th>
                      <td>
                        Number of activities to return, 1 to 500. Defaults to
                        100. <code>total</code> still shows the full count for
                        the range.
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <CodeBlock label="Request" code={ACTIVITIES_CURL} />
              <CodeBlock label="Response (shortened)" code={ACTIVITIES_RESPONSE} />

              <h3>List wellness days</h3>
              <p className="dev-endpoint">
                <span className="dev-method">GET</span>
                <span className="dev-path">/api/v1/wellness</span>
                <span className="dev-scope">wellness:read</span>
              </p>
              <p>
                Returns one record per day, oldest first: resting heart rate,
                HRV, sleep, steps, weight, fitness (CTL), fatigue (ATL), ramp
                rate, and readiness when the source has them. Uses the same{" "}
                <code>oldest</code> and <code>newest</code> query rules as
                activities. Fields a source does not provide come back as{" "}
                <code>null</code>.
              </p>
              <CodeBlock label="Request" code={WELLNESS_CURL} />
              <CodeBlock label="Response (shortened)" code={WELLNESS_RESPONSE} />
            </section>

            <section id="errors">
              <h2>Errors and limits</h2>
              <p>
                Error responses use the same shape everywhere. The HTTP status
                tells the class of problem, and <code>message</code> says what
                to do next.
              </p>
              <CodeBlock label="Error body" code={ERROR_RESPONSE} />
              <div className="ed-table-wrap">
                <table className="ed-table">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>Code</th>
                      <th>Meaning</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <th scope="row">400</th>
                      <td>
                        <code>validation_error</code>
                      </td>
                      <td>A date or limit value is not valid.</td>
                    </tr>
                    <tr>
                      <th scope="row">401</th>
                      <td>
                        <code>invalid_token</code>
                      </td>
                      <td>
                        The key is missing, revoked, invalid, or the access token
                        expired.
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">403</th>
                      <td>
                        <code>insufficient_scope</code>
                      </td>
                      <td>The token does not carry the scope this endpoint needs.</td>
                    </tr>
                    <tr>
                      <th scope="row">409</th>
                      <td>
                        <code>source_not_connected</code>
                      </td>
                      <td>
                        Connect intervals.icu, Garmin Connect, or Fitbit in
                        Settings first.
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">429</th>
                      <td>
                        <code>rate_limited</code>
                      </td>
                      <td>
                        Too many requests. Wait for the time in{" "}
                        <code>Retry-After</code> seconds.
                      </td>
                    </tr>
                    <tr>
                      <th scope="row">503</th>
                      <td>
                        <code>api_not_ready</code>
                      </td>
                      <td>The server has not run the public API migration yet.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <ul>
                <li>API v1 allows 120 requests per minute per token.</li>
                <li>
                  Provider limits still apply. Garmin reads are paced about one
                  second apart, so wellness ranges can take a few seconds.
                </li>
                <li>
                  OAuth registration is limited to 10 apps per 10 minutes per
                  address. Token and revoke endpoints allow 60 requests per
                  minute.
                </li>
              </ul>
            </section>

            <section id="openapi">
              <h2>OpenAPI and discovery</h2>
              <ul>
                <li>
                  <a href="/openapi.json">OpenAPI 3.1 document</a> for code
                  generators and API clients.
                </li>
                <li>
                  {/* Metadata routes come from next.config.ts rewrites, not pages. */}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a href="/.well-known/oauth-authorization-server">
                    OAuth authorization server metadata
                  </a>{" "}
                  lists the authorize, token, register, and revoke endpoints.
                </li>
                <li>
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a href="/.well-known/oauth-protected-resource">
                    Protected resource metadata
                  </a>{" "}
                  names zone2.fyi as the authorization server for{" "}
                  <code>/api/v1</code>.
                </li>
              </ul>
            </section>

            <div className="ed-inline-cta">
              <p>
                Create a key in Settings and make your first request in a
                minute.
              </p>
              <div className="ed-inline-actions">
                <Link href="/settings#api" className="ed-btn">
                  Open API settings
                  <ArrowRight aria-hidden="true" strokeWidth={1.9} />
                </Link>
                <Link href="/signup" className="ed-btn ed-btn-quiet">
                  Create a zone2 account
                </Link>
              </div>
            </div>
          </div>
        </div>
      </article>
    </main>
  );
}
