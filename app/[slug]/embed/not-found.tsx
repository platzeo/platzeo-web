// The embed of an address that matches no restaurant (a typo in the snippet,
// or a restaurant that has left and whose old address no longer redirects).
//
// The frame sits inside a restaurant's own website. It used to show the main
// site's 404 page there: the platzeo logo, German only, and a button to
// platzeo.de that cannot load inside a frame. Now it is a short notice in the
// look of the closed booking page, without links. The answer is still a 404.

import { EmbedNotice } from "./embed-notice";

export default function EmbedNotFound() {
  return <EmbedNotice />;
}
