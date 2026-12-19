// The client's logo and icon in the CMS admin (issue 589): Payload's `admin.components.graphics`.
// Logo: the login screen. Icon: the nav's home link. Both versions are in the page and
// graphics.css shows the one for Payload's light or dark theme (data-theme on <html>).
import "./graphics.css";
import { cmsAdminTheme, type CmsAdminImage } from "../admin-theme.ts";

function Pair({ image, alt, className }: { image: CmsAdminImage; alt: string; className: string }) {
  return (
    <>
      {(["light", "dark"] as const).map((v) => (
        <img
          key={v}
          src={image[v]}
          width={image.width}
          height={image.height}
          alt={alt}
          className={`${className} tn-cms-${v}`}
        />
      ))}
    </>
  );
}

export function Logo() {
  const theme = cmsAdminTheme();
  return theme ? <Pair image={theme.logo} alt={theme.name} className="tn-cms-logo" /> : null;
}

export function Icon() {
  const theme = cmsAdminTheme();
  // The nav link around it is named by Payload; the image adds nothing to read out.
  return theme ? <Pair image={theme.icon} alt="" className="tn-cms-icon" /> : null;
}
