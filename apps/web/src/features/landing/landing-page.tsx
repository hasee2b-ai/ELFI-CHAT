import Image from "next/image";
import { Brand } from "../../components/brand";
import {
  LandingAppearance,
  LandingMobileNav,
  ReasoningDemo,
} from "./landing-controls";
import { models, questions, sections } from "./landing-content";
import { LandingIcon } from "./landing-icon";
import { ImageDemo } from "./image-demo";
import { ProductPreview } from "./product-preview";

const signIn = { href: "/login", label: "Sign in" };
const create = { href: "/register", label: "Create an account" };

export function LandingPage({
  accounts,
  registration,
}: {
  accounts: boolean;
  registration: boolean;
}) {
  const access = registration ? create : { ...signIn, label: "Open ELFI CHAT" };
  const navigationAction = accounts
    ? registration
      ? create
      : signIn
    : undefined;

  return (
    <div className="landing" id="top">
      <a className="landing-skip" href="#landing-main">
        Skip to content
      </a>
      <header className="landing-header">
        <div className="landing-frame landing-header-inner">
          <a href="#top" aria-label="ELFI CHAT home" className="landing-brand">
            <Brand />
          </a>
          <nav className="landing-desktop-nav" aria-label="Main navigation">
            {sections.map(({ id, label }) => (
              <a key={id} href={`#${id}`}>
                {label}
              </a>
            ))}
          </nav>
          <div className="landing-header-actions">
            <LandingAppearance />
            {accounts && registration && (
              <a className="landing-header-login" href={signIn.href}>
                {signIn.label}
              </a>
            )}
            {navigationAction && (
              <a
                className="landing-button landing-primary landing-header-cta"
                href={navigationAction.href}
              >
                {navigationAction.label}
                <LandingIcon name="arrow" />
              </a>
            )}
            <LandingMobileNav action={accounts ? signIn : undefined} />
          </div>
        </div>
      </header>
      <main id="landing-main" tabIndex={-1}>
        <section className="landing-hero" aria-labelledby="landing-title">
          <div className="landing-frame">
            <div className="landing-hero-copy">
              <h1 id="landing-title">
                Think smarter.
                <br />
                <em>Create better.</em>
              </h1>
              <p>
                Your everyday AI companion for exploring ideas, solving
                problems, and understanding the images you share.
              </p>
              <div className="landing-hero-actions">
                {accounts && (
                  <a
                    className="landing-button landing-primary"
                    href={access.href}
                  >
                    {access.label}
                    <LandingIcon name="arrow" />
                  </a>
                )}
                <a
                  className={
                    accounts
                      ? "landing-button landing-secondary"
                      : "landing-button landing-primary"
                  }
                  href="#features"
                >
                  Explore features
                  <LandingIcon name="down" />
                </a>
              </div>
            </div>
            <figure className="landing-hero-stage">
              <div
                className="landing-float landing-float-code"
                aria-hidden="true"
              >
                <span className="landing-float-icon">
                  <LandingIcon name="code" />
                </span>
                <strong>Understand code</strong>
                <code>
                  <span>const</span> ideas = [];
                </code>
              </div>
              <div
                className="landing-float landing-float-writing"
                aria-hidden="true"
              >
                <span className="landing-float-icon">
                  <LandingIcon name="pen" />
                </span>
                <strong>Find the right words</strong>
                <span>Rewrite this opening with a warmer tone.</span>
              </div>
              <ProductPreview />
              <div
                className="landing-float landing-float-image"
                aria-hidden="true"
              >
                <Image
                  src="/landing/coast.webp"
                  alt=""
                  width={148}
                  height={92}
                  sizes="148px"
                />
                <strong>
                  <LandingIcon name="image" /> Ask about a photo
                </strong>
              </div>
              <div
                className="landing-float landing-float-learn"
                aria-hidden="true"
              >
                <span className="landing-float-icon">
                  <LandingIcon name="book" />
                </span>
                <strong>Learn a concept</strong>
                <span>Why does the Moon affect tides?</span>
              </div>
              <figcaption>Illustrated ELFI CHAT workspace</figcaption>
            </figure>
          </div>
        </section>

        <section
          className="landing-section landing-frame"
          id="models"
          tabIndex={-1}
        >
          <div className="landing-section-title">
            <h2>
              Two powerful models. <em>Your choice.</em>
            </h2>
            <p>
              Choose a model and a reasoning level for the conversation you’re
              having.
            </p>
          </div>
          <div className="landing-models">
            {models.map((model, index) => (
              <article className="landing-model" key={model.short}>
                <Image
                  className="landing-model-art"
                  src={
                    index === 0 ? "/landing/orbit.webp" : "/landing/ribbon.webp"
                  }
                  alt=""
                  width={640}
                  height={480}
                  sizes="(max-width: 650px) 90vw, 550px"
                />
                <span className="landing-model-availability">
                  {model.availability}
                </span>
                <h3>{model.name}</h3>
                <p>{model.description}</p>
                <ul aria-label="Reasoning levels">
                  {model.levels.map((level) => (
                    <li key={level}>{level}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
          <div className="landing-reasoning">
            <div>
              <h2>
                Choose how your AI <em>thinks.</em>
              </h2>
              <p>
                Pick a reasoning setting to suit the task. Medium is available
                on Flash Lite. Try the controls in this preview.
              </p>
            </div>
            <ReasoningDemo />
          </div>
        </section>

        <section
          className="landing-section landing-frame landing-cases"
          id="use-cases"
          tabIndex={-1}
        >
          <div className="landing-section-title">
            <h2>
              One AI. <em>Endless possibilities.</em>
            </h2>
          </div>
          <div className="landing-case-grid">
            <article className="landing-case landing-case-writing">
              <Image
                src="/landing/desk.webp"
                alt=""
                width={792}
                height={500}
                sizes="(max-width: 700px) 90vw, 480px"
              />
              <div>
                <h3>Writing and creativity</h3>
                <p>
                  Draft, refine, summarize, or start with a blank page and a
                  question.
                </p>
                <p className="landing-writing-line">
                  <q>The city was still quiet when the first train arrived.</q>
                </p>
              </div>
            </article>
            <article className="landing-case landing-case-code">
              <h3>Coding assistance</h3>
              <p>
                Read unfamiliar code and explore why it behaves the way it does.
              </p>
              <div className="landing-editor">
                <header>helpers.ts</header>
                <pre>
                  <code>
                    <span>function</span> unique(items: string[]) {"{"}
                    {"\n"}
                    {"  "}
                    <span>return</span> [...new Set(items)];{"\n"}
                    {"}"}
                  </code>
                </pre>
                <p>A Set keeps one copy of each value.</p>
              </div>
            </article>
            <article className="landing-case landing-case-learn">
              <h3>Learning and education</h3>
              <p>Explore a new concept through a step-by-step explanation.</p>
              <div className="landing-mini-note">
                <LandingIcon name="book" />
                <span>
                  <strong>Why do tides change?</strong>
                  <br />
                  The Moon’s gravity pulls on Earth’s oceans.
                </span>
              </div>
            </article>
            <article className="landing-case landing-case-problem">
              <h3>Problem-solving</h3>
              <p>
                Break a complex question into smaller pieces and compare
                approaches.
              </p>
              <div className="landing-route-art" aria-hidden="true">
                <span>Plan a workshop</span>
                <span>Compare venues</span>
                <span>Check capacity</span>
              </div>
            </article>
            <article className="landing-case landing-case-image">
              <Image
                src="/landing/coast.webp"
                alt=""
                width={720}
                height={420}
                sizes="(max-width: 700px) 90vw, 330px"
              />
              <div>
                <h3>Image understanding</h3>
                <p>Where does this trail lead?</p>
              </div>
            </article>
            <article className="landing-case landing-case-ideas">
              <h3>Brainstorming</h3>
              <p>Explore a few different directions before settling on one.</p>
              <div className="landing-idea-art" aria-hidden="true">
                <span>Field notes</span>
                <span>Interview series</span>
                <span>Photo essay</span>
              </div>
            </article>
          </div>
        </section>

        <section
          className="landing-section landing-image-section"
          aria-labelledby="landing-image-title"
        >
          <div className="landing-frame landing-image-layout">
            <div className="landing-image-copy">
              <h2 id="landing-image-title">
                Upload it. Ask about it. <em>Understand it.</em>
              </h2>
              <p>
                Share a JPEG or PNG with Flash Lite and ask about the details
                you want to understand.
              </p>
              <p className="landing-quiet">
                Submitted images are sent to SenseNova for processing.
              </p>
            </div>
            <ImageDemo />
          </div>
        </section>

        <section
          className="landing-section landing-frame"
          id="features"
          tabIndex={-1}
        >
          <div className="landing-section-title">
            <h2>
              Everything you need <em>to stay organized.</em>
            </h2>
            <p>Pick up where you left off and keep the useful parts close.</p>
          </div>
          <div className="landing-tools-grid">
            <article className="landing-tool landing-tool-search">
              <h3>Find any saved conversation</h3>
              <p>
                Search titles and message text, or pin conversations you return
                to. Rename or delete them from your history.
              </p>
              <div className="landing-search-demo" aria-hidden="true">
                <span>
                  <LandingIcon name="search" /> weekend
                </span>
                <strong>
                  A <mark>weekend</mark> in Copenhagen
                </strong>
                <small>…leave space to wander…</small>
                <strong className="landing-pinned-sample">
                  <LandingIcon name="pin" /> Pinned · Weekend trip notes
                </strong>
              </div>
            </article>
            <article className="landing-tool landing-tool-edit">
              <h3>Explore a different direction</h3>
              <p>
                Edit and resend into a new conversation or regenerate a response
                while keeping earlier attempts.
              </p>
              <div className="landing-edit-preview" aria-hidden="true">
                <span>Explain this with a concrete example.</span>
                <small>Edited message</small>
              </div>
              <div className="landing-tool-pills" aria-hidden="true">
                <span>
                  <LandingIcon name="pen" /> Edit message
                </span>
                <span>
                  <LandingIcon name="refresh" /> Regenerate
                </span>
              </div>
            </article>
            <article className="landing-tool landing-tool-export">
              <h3>Take useful answers with you</h3>
              <p>
                Copy replies and code blocks, or export a conversation in
                Markdown or plain text.
              </p>
              <div className="landing-tool-pills" aria-hidden="true">
                <span>
                  <LandingIcon name="copy" /> Copy response
                </span>
                <span>
                  <LandingIcon name="download" /> Markdown
                </span>
                <span>
                  <LandingIcon name="download" /> Plain text
                </span>
              </div>
            </article>
            <article className="landing-tool landing-tool-history">
              <h3>Keep working in your space</h3>
              <p>
                Return to saved history and attachments in your private account
                workspace. Choose light, dark, or system appearance.
              </p>
              <div className="landing-edit-preview" aria-hidden="true">
                <span>
                  <LandingIcon name="clip" /> studio-reference.jpg
                </span>
                <small>Attached to “Notes for the first draft”</small>
              </div>
              <div className="landing-tool-pills" aria-hidden="true">
                <span>Light appearance</span>
                <span>Dark appearance</span>
              </div>
            </article>
          </div>
        </section>

        <section
          className="landing-section landing-responsive"
          aria-labelledby="landing-responsive-title"
        >
          <div className="landing-frame">
            <div className="landing-section-title">
              <h2 id="landing-responsive-title">
                Your workspace, <em>wherever you are.</em>
              </h2>
              <p>
                Open your sidebar, reason through a question, or attach a photo
                on desktop and mobile.
              </p>
            </div>
            <figure className="landing-devices">
              <ProductPreview photo />
              <ProductPreview mobile />
              <figcaption>Illustrated desktop and mobile layouts</figcaption>
            </figure>
          </div>
        </section>

        <section
          className="landing-section landing-frame landing-faq"
          id="faq"
          tabIndex={-1}
        >
          <h2>
            Common <em>questions.</em>
          </h2>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question} name="landing-faq">
                <summary>
                  {question}
                  <LandingIcon name="plus" />
                </summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section
          className="landing-frame landing-cta"
          aria-labelledby="landing-final-title"
        >
          <div>
            <h2 id="landing-final-title">
              Make room for <em>curiosity.</em>
            </h2>
            <p>Your next great idea starts with a conversation.</p>
            {accounts ? (
              <a className="landing-button landing-primary" href={access.href}>
                {access.label}
                <LandingIcon name="arrow" />
              </a>
            ) : (
              <a className="landing-button landing-primary" href="#models">
                Explore the models
                <LandingIcon name="arrow" />
              </a>
            )}
          </div>
        </section>
      </main>
      <footer className="landing-frame landing-footer">
        <a className="landing-brand" aria-label="ELFI CHAT home" href="#top">
          <Brand />
        </a>
        <nav aria-label="Footer navigation">
          {sections.map(({ id, label }) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
          {accounts && <a href={signIn.href}>{signIn.label}</a>}
        </nav>
        <small>© {new Date().getUTCFullYear()} ELFI CHAT</small>
      </footer>
    </div>
  );
}
