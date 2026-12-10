// Swagger UI page for /docs. The assets come from jsDelivr pinned to one version with
// Subresource Integrity, and a page-specific CSP allows nothing else (the init script is
// a static asset, so no inline script is needed).
const SWAGGER_UI = "https://cdn.jsdelivr.net/npm/swagger-ui-dist@5.36.0/";
const BUNDLE_SRI = "sha384-fUpRgC19yPykTqzdrUbdAg8NTiu16NEKf9U12J+IJWCg8/1mEI8f2+PEIz60Wyd+";
const CSS_SRI = "sha384-z/AtSaOHGn5MJ5auAHXUypohywlIWLBZo1jeGmhdpVIbCnFhxAH92cwdV41oyINc";

export const DOCS_CSP = [
  "default-src 'none'",
  `script-src 'self' ${SWAGGER_UI}`,
  `style-src ${SWAGGER_UI}`,
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

export const DOCS_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Recruitment assistant API – Swagger UI</title>
    <link rel="stylesheet" href="${SWAGGER_UI}swagger-ui.css" integrity="${CSS_SRI}" crossorigin="anonymous" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="${SWAGGER_UI}swagger-ui-bundle.js" integrity="${BUNDLE_SRI}" crossorigin="anonymous"></script>
    <script src="/swagger-init.js"></script>
  </body>
</html>
`;
