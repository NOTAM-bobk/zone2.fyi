/**
 * Loading placeholders for the sign-in and sign-up pages, drawn in the same
 * shapes as the real screens so nothing jumps when they arrive.
 */

function Bone({ className = "" }: { className?: string }) {
  return <span aria-hidden="true" className={`auth-bone ${className}`} />;
}

export function LoginSkeleton() {
  return (
    <div className="auth-page" aria-busy="true" aria-label="Loading sign-in">
      <header className="auth-header">
        <Bone className="auth-bone-brand" />
        <Bone className="auth-bone-back" />
      </header>
      <main className="auth-main">
        <div className="auth-card">
          <Bone className="auth-bone-kicker" />
          <Bone className="auth-bone-title" />
          <Bone className="auth-bone-line" />
          <Bone className="auth-bone-button auth-bone-gap" />
          <Bone className="auth-bone-divider" />
          <div className="auth-bone-stack">
            <Bone className="auth-bone-field" />
            <Bone className="auth-bone-field" />
            <Bone className="auth-bone-button auth-bone-ink" />
          </div>
          <Bone className="auth-bone-switch" />
        </div>
      </main>
    </div>
  );
}

export function SignupSkeleton() {
  return (
    <div className="su-page" aria-busy="true" aria-label="Loading sign-up">
      <div className="su-grid">
        <section className="su-form-panel su-form-panel-loading">
          <div className="su-form-inner">
            <div className="su-header">
              <Bone className="auth-bone-brand" />
              <Bone className="auth-bone-back" />
            </div>
            <Bone className="auth-bone-hero" />
            <Bone className="auth-bone-sub" />
            <Bone className="auth-bone-button su-bone-gap" />
            <Bone className="auth-bone-or" />
            <div className="auth-bone-stack">
              <div className="su-row">
                <Bone className="auth-bone-field" />
                <Bone className="auth-bone-field" />
              </div>
              <Bone className="auth-bone-field" />
              <Bone className="auth-bone-field" />
              <Bone className="auth-bone-check" />
              <Bone className="auth-bone-button auth-bone-ink" />
            </div>
          </div>
        </section>
        <div className="su-art su-art-loading" aria-hidden="true">
          <div className="su-art-content">
            <div>
              <Bone className="auth-bone-art auth-bone-art-a" />
              <Bone className="auth-bone-art auth-bone-art-b" />
            </div>
            <Bone className="auth-bone-art auth-bone-art-link" />
          </div>
        </div>
      </div>
    </div>
  );
}
