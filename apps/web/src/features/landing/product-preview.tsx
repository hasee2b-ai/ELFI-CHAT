import Image from "next/image";
import { Brand } from "../../components/brand";
import { LandingIcon } from "./landing-icon";

export function ProductPreview({
  mobile = false,
  photo = false,
}: {
  mobile?: boolean;
  photo?: boolean;
}) {
  return (
    <div
      className={
        mobile
          ? "landing-app-preview landing-app-mobile"
          : "landing-app-preview"
      }
      aria-hidden="true"
      data-ui=""
    >
      {!mobile && (
        <div className="landing-app-sidebar">
          <Brand />
          <div className="landing-app-new">
            <LandingIcon name="plus" /> New chat
          </div>
          <span>
            <LandingIcon name="search" /> Search conversations
          </span>
          <small>Pinned</small>
          <span className="landing-app-selected">
            <LandingIcon name="pin" />{" "}
            {photo ? "Museum facade study" : "A weekend in Copenhagen"}
          </span>
          <small>Conversations</small>
          <span>Notes for the first draft</span>
          <span>Frontend interview prep</span>
          <span>How tides work</span>
          <span className="landing-app-avatar">E</span>
        </div>
      )}
      <div className="landing-app-main">
        <div className="landing-app-top">
          {mobile && <LandingIcon name="menu" />}
          <span>
            {photo ? "Museum facade study" : "A weekend in Copenhagen"}
          </span>
        </div>
        <div className="landing-app-transcript">
          <div className="landing-app-bubble">
            {photo && (
              <Image
                src="/landing/arches.webp"
                alt=""
                width={144}
                height={94}
                sizes="144px"
              />
            )}
            {photo
              ? "What gives this facade its rhythm?"
              : "Help me plan a slow weekend in Copenhagen."}
          </div>
          <div className="landing-app-answer">
            <Brand compact />
            <div>
              <strong>
                {photo
                  ? "A repeating pattern of arches"
                  : "A weekend worth taking slowly"}
              </strong>
              <p>
                {photo
                  ? "The arches repeat at regular intervals. Recessed shadows help distinguish each opening."
                  : "Start by the water, then leave space to wander."}
              </p>
              {!photo && (
                <p>
                  <b>Saturday.</b> Take the harbor path from Nyhavn, then cross
                  to Christianshavn for lunch.
                </p>
              )}
              <div className="landing-app-tools">
                <LandingIcon name="copy" />
                <LandingIcon name="refresh" />
              </div>
            </div>
          </div>
        </div>
        <div className="landing-app-composer">
          <span>Ask ELFI anything…</span>
          <div>
            <LandingIcon name="clip" />
            <span>
              6.8 Flash Lite <LandingIcon name="chevron" />
            </span>
            <span>
              High <LandingIcon name="chevron" />
            </span>
            <i>
              <LandingIcon name="up" />
            </i>
          </div>
        </div>
      </div>
    </div>
  );
}
