import { Below } from "@/components/converter/below";
import { Converter } from "@/components/converter/converter";
import { SamplePages } from "@/components/converter/sample-pages";
import { SiteFooter } from "@/components/site/footer";
import { getFlavors, getSamples } from "@/lib/data";

/** The converter is the home page. What it needs to know is read when the site is built. */
export default function Home() {
  return (
    <Converter flavors={getFlavors()} samples={getSamples()}>
      <SamplePages />
      <Below />
      <SiteFooter />
    </Converter>
  );
}
