import path from "node:path";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { Locale } from "next-intl";
import { sha256Hex } from "./crypto";
import { formatBucharestDateTime } from "./whatsapp";

let fontRegistered = false;
function ensureFont() {
  if (fontRegistered) return;
  const dir = path.join(process.cwd(), "node_modules", "dejavu-fonts-ttf", "ttf");
  Font.register({
    family: "DejaVuSans",
    fonts: [
      { src: path.join(dir, "DejaVuSans.ttf"), fontWeight: 400 },
      { src: path.join(dir, "DejaVuSans-Bold.ttf"), fontWeight: 700 },
    ],
  });
  fontRegistered = true;
}

const styles = StyleSheet.create({
  page: {
    backgroundColor: "#ffffff",
    color: "#1b1b19",
    fontFamily: "DejaVuSans",
    fontSize: 10,
    lineHeight: 1.5,
    paddingTop: 36,
    paddingBottom: 42,
    paddingHorizontal: 40,
  },
  bar: {
    height: 4,
    backgroundColor: "#fa5023",
    marginBottom: 18,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderBottomWidth: 1,
    borderBottomColor: "#d9d8d0",
    paddingBottom: 10,
    marginBottom: 16,
  },
  brand: {
    fontSize: 14,
    fontWeight: 700,
    color: "#1b1b19",
  },
  meta: {
    fontSize: 8.5,
    color: "#5d5d57",
    textAlign: "right",
  },
  paragraph: {
    marginBottom: 10,
  },
  heading: {
    fontSize: 11,
    fontWeight: 700,
    marginBottom: 6,
    marginTop: 6,
  },
  footer: {
    marginTop: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#d9d8d0",
    fontSize: 8.5,
    color: "#5d5d57",
  },
  footerTitle: {
    fontSize: 9.5,
    fontWeight: 700,
    color: "#1b1b19",
    marginBottom: 4,
  },
});

export function interpolateContract(body: string, variables: Record<string, string>) {
  return body.replace(/\{\{([a-z0-9_]+)\}\}/g, (_, key: string) => {
    const value = variables[key]?.trim();
    return value ? value : "—";
  });
}

export async function renderContractPdf({
  locale,
  reference,
  templateKey,
  templateVersion,
  body,
  variables,
  signedAt,
}: {
  locale: Locale;
  reference: string;
  templateKey: string;
  templateVersion: number;
  body: string;
  variables: Record<string, string>;
  signedAt: Date;
}) {
  ensureFont();
  const resolved = interpolateContract(body, variables);
  const blocks = resolved.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  const signedLabel = formatBucharestDateTime(signedAt, locale);
  const isEn = locale === "en";

  const doc = (
    <Document title={`BookingArtisti ${reference}`} author="BookingArtisti.com">
      <Page size="A4" style={styles.page}>
        <View style={styles.bar} />
        <View style={styles.header}>
          <Text style={styles.brand}>BookingArtisti.com</Text>
          <View style={styles.meta}>
            <Text>{isEn ? `Ref: ${reference}` : `Ref.: ${reference}`}</Text>
            <Text>{`${templateKey} v${templateVersion} (${locale.toUpperCase()})`}</Text>
          </View>
        </View>

        {blocks.map((block, index) => {
          const lines = block.split("\n");
          const isTitle = index === 0 || /^\d+\.\s/.test(lines[0]);
          if (isTitle && lines.length > 1) {
            return (
              <View key={index} style={styles.paragraph}>
                <Text style={styles.heading}>{lines[0]}</Text>
                <Text>{lines.slice(1).join("\n")}</Text>
              </View>
            );
          }
          return (
            <Text key={index} style={isTitle ? styles.heading : styles.paragraph}>
              {block}
            </Text>
          );
        })}

        <View style={styles.footer}>
          <Text style={styles.footerTitle}>
            {isEn ? "Electronic acceptance record" : "Confirmare acceptare electronică"}
          </Text>
          <Text>
            {isEn
              ? `Signed electronically on ${signedLabel} (Europe/Bucharest).`
              : `Semnat electronic la ${signedLabel} (Europe/Bucharest).`}
          </Text>
          <Text>
            {isEn
              ? "Acknowledgements confirmed: contract terms accepted, provided details accurate, privacy notice read."
              : "Confirmări bifate: termeni contractuali acceptați, date verificate ca fiind corecte, notă de informare citită."}
          </Text>
        </View>
      </Page>
    </Document>
  );

  const raw = await renderToBuffer(doc);
  const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  return { buffer, sha256: sha256Hex(buffer) };
}
