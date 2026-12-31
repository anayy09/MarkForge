import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteFooter } from "@/components/site/footer";
import { SiteNav } from "@/components/site/nav";
import { DOCS, REPO_URL } from "@/lib/links";

export const metadata: Metadata = {
  title: "Help",
  description: "How to copy from an AI chat, what does not convert well, and what happens to your files.",
};

export default function HelpPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteNav />
      <main id="main" className="mx-auto w-full max-w-[760px] flex-1 px-4 pb-20">
        <h1 className="headline mt-8 text-[36px] sm:mt-14 sm:text-[52px]">Help</h1>
        <Topic title="Copying from an AI chat">
          <p>
            Use the copy button under the answer, not the mouse. The button copies the headings, tables and equations.
            Selecting the text with the mouse often loses them.
          </p>
          <p>Then paste it into the box on the start page. Pressing Ctrl and V, or Command and V on a Mac, is enough.</p>
        </Topic>
        <Topic title="What is Markdown?">
          <p>
            Plain text with small marks for formatting: <code>#</code> starts a heading and <code>**two stars**</code> make
            bold. AI chats write it, and so do GitHub, many wikis and note apps.
          </p>
        </Topic>
        <Topic title="Using your company's template">
          <p>
            Open the style button under the page and choose &quot;Match my own Word file&quot;. Your document takes over its
            fonts, colours, logo, header and footer. The template is kept on this device only.
          </p>
        </Topic>
        <Topic title="What does not convert well">
          <ul>
            <li>Markdown has no merged table cells. Such a table is kept as HTML inside the text, or split if you prefer.</li>
            <li>Opening a PDF gives its text only. Tables become plain lines, and pictures are left out.</li>
            <li>A PDF we make cannot follow your own Word template, or show Chinese, Japanese, Korean or most emoji. A Word file can.</li>
            <li>A scanned page is a picture of text, so there is nothing to read in it here.</li>
            <li>Charts, SmartArt and drawings made in Word are left out of Markdown, and you are told.</li>
            <li>Files in the old .doc format have to be saved as .docx in Word first.</li>
          </ul>
          <p>
            <a href={DOCS.limits} target="_blank" rel="noreferrer noopener">The full list, with the technical detail</a>
          </p>
        </Topic>
        <Topic title="What happens to your files">
          <p>
            Text, Markdown, Word and web pages are converted on your own device. They are never sent anywhere.
          </p>
          <p>
            PDF, Excel and PowerPoint files are read on our server. We ask before sending one, we do not receive its name,
            and we do not keep it.
          </p>
          <p>
            AI agent files are different. To find the rules in a project, its text and the names of its files go to our
            server and on to a language model that another service runs for us. The models are Gemma and gpt-oss, which
            are open. You see the text first, and nothing is sent until you agree. We do not keep it. You can also go on without the model, and then nothing is sent.
          </p>
          <p>
            Your last text, your options and your template are kept in this browser, so that you can go on later.
            &quot;Clear saved data&quot; at the bottom of the page removes them.
          </p>
        </Topic>
        <Topic title="Something went wrong">
          <p>
            <a href={`${REPO_URL}/issues/new`} target="_blank" rel="noreferrer noopener">Report it on GitHub</a>. The form is
            public, so describe the problem and leave out anything private.
          </p>
        </Topic>
      </main>
      <SiteFooter />
    </div>
  );
}

function Topic({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6 rounded-[28px] bg-sheet px-6 py-6 text-[17px] shadow-raised sm:px-9 sm:py-7 [&_a]:font-semibold [&_a]:text-action [&_a]:underline [&_a]:underline-offset-4 [&_code]:rounded-md [&_code]:bg-track [&_code]:px-1.5 [&_code]:font-mono [&_code]:text-[0.88em] [&_li]:mt-2 [&_p]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
      <h2 className="text-[21px] font-bold">{title}</h2>
      {children}
    </section>
  );
}
