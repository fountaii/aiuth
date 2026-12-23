import { PAID_PLANS, PLANS } from "@oauth/auth/plans";

import { LEGAL } from "@/lib/legal";
import { PROVIDER_IDS } from "@/lib/providers";

export const HOME = {
  title: "aiuth: sign in with Claude, Codex and 30 other AIs",
  description:
    "Open source sign-in that lets people use their own AI account in your app. Add one button and get an OpenAI-compatible API for each user.",
};

export const FAQ = [
  {
    question: "What is aiuth?",
    answer: `aiuth is an open source sign-in service for apps that use AI. People sign in with one of ${PROVIDER_IDS.length} AI accounts, such as Claude, Codex, Grok or Kimi, and your app gets their profile and an OpenAI-compatible API that runs on that account.`,
  },
  {
    question: "Who pays for the tokens?",
    answer:
      "The person who signs in, through the AI account they connect. You pay aiuth only for the sign-in and the containers, or nothing if you host it yourself.",
  },
  {
    question: "Do the AI providers allow this?",
    answer:
      "It depends on the provider, and you need to check before you launch. Anthropic, for example, doesn’t let third-party developers offer Claude.ai login or use people’s Claude subscriptions in their apps without its permission. aiuth can’t give that permission, and it isn’t affiliated with any provider.",
  },
  {
    question: "Can my app see someone’s password or saved sign-in?",
    answer:
      "No. The password is typed on the provider’s page. The sign-in stays in a container that belongs to that person and your app, and your server only gets a connection ID.",
  },
  {
    question: "Does it work with the OpenAI SDK?",
    answer:
      "Yes. Set the base address to aiuth, use your client secret as the key and send the user’s ID in the X-Connection-Id header. Chat Completions and streaming work, and the model you ask for picks the provider.",
  },
  {
    question: "How much does aiuth cost?",
    answer: `It’s free for ${PLANS.free.apps} app and ${PLANS.free.users} connected users. ${PAID_PLANS.map((plan) => `${plan.name} costs $${plan.price} per month for ${plan.apps} apps and ${plan.users} connected users.`).join(" ")} For more than that, email ${LEGAL.contactEmail}. The code is under the MIT license, so you can also run it on your own server for free.`,
  },
];
