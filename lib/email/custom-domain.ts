/** Mails to a restaurant's owners about their own domain. */
import { appBaseUrl, escapeHtml as h } from "@/lib/security";
import { sendMail } from "./transport";
import { headline, layout, paragraph, primaryButton } from "./templates";

export type CustomDomainMail = {
  /** lost: leads elsewhere. silent: its DNS servers do not answer. certificate: it is not renewed. */
  kind: "lost" | "silent" | "certificate";
  restaurantName: string;
  domain: string;
  /** A CAA entry of the domain is the reason. */
  caa?: boolean;
};

/** HTML; every value in it is escaped by the caller. */
function textOf(kind: CustomDomainMail["kind"], domain: string, restaurant: string, caa?: boolean) {
  const reach = "G&auml;ste erreichen die Buchungsseite weiter unter ihrer Adresse bei platzeo, und neue E-Mails verlinken wieder dorthin.";
  switch (kind) {
    case "lost":
      return {
        title: "Ihre Domain zeigt nicht mehr zu platzeo",
        what: `der DNS-Eintrag von ${domain} f&uuml;hrt seit einem Tag nicht mehr zur Buchungsseite von ${restaurant}. ${reach}`,
        todo: "Wenn Sie die Domain weiter nutzen m&ouml;chten, setzen Sie den DNS-Eintrag bitte wieder so, wie er in den Einstellungen steht. Sie wird dann von selbst wieder aktiv.",
      };
    case "silent":
      return {
        title: "Ihre Domain ist nicht erreichbar",
        what: `die DNS-Server von ${domain} antworten seit einem Tag nicht. ${reach}`,
        todo: "Fragen Sie bitte bei dem Anbieter nach, bei dem Ihre Domain liegt. Sobald seine Server wieder antworten, wird die Domain von selbst wieder genutzt.",
      };
    case "certificate":
      return {
        title: "Das Zertifikat Ihrer Domain l&auml;sst sich nicht erneuern",
        what: `das Zertifikat von ${domain} l&auml;uft ab, und wir k&ouml;nnen es nicht erneuern. ${reach}`,
        todo: caa
          ? "Ein CAA-Eintrag Ihrer Domain l&auml;sst Let&rsquo;s Encrypt nicht zu. Legen Sie bei Ihrem Domain-Anbieter bitte einen weiteren CAA-Eintrag mit dem Wert <strong>0 issue &quot;letsencrypt.org&quot;</strong> an."
          : "Den Grund sehen Sie in den Einstellungen. Wenn er Ihnen nicht weiterhilft, schreiben Sie bitte an support@platzeo.de.",
      };
  }
}

const SUBJECT = {
  lost: (domain: string) => `${domain} zeigt nicht mehr zu platzeo`,
  silent: (domain: string) => `${domain} ist nicht erreichbar`,
  certificate: (domain: string) => `Das Zertifikat von ${domain} läuft ab`,
};

export function customDomainMail(data: CustomDomainMail): { subject: string; html: string } {
  const restaurant = h(data.restaurantName);
  const { title, what, todo } = textOf(data.kind, `<strong>${h(data.domain)}</strong>`, restaurant, data.caa);
  return {
    subject: SUBJECT[data.kind](data.domain),
    html: layout(
      `
    ${headline(title)}
    ${paragraph("Guten Tag,")}
    ${paragraph(what)}
    ${paragraph(todo)}
    ${primaryButton(`${appBaseUrl()}/admin/booking-page?tab=domain`, "Einstellungen &ouml;ffnen")}
  `,
      "platform",
      "de",
      `Sie erhalten diese E-Mail, weil Ihnen ${restaurant} bei platzeo geh&ouml;rt.`,
    ),
  };
}

/** Whether the mail went out; never throws. */
export async function sendCustomDomainMail(to: readonly string[], data: CustomDomainMail): Promise<boolean> {
  try {
    return await sendMail({ to, ...customDomainMail(data) });
  } catch (err) {
    console.error("[email] custom domain mail failed:", err);
    return false;
  }
}
