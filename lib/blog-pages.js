'use strict';
const { layout } = require('./site-pages');
const articlePath = '/blog/website-maintenance-checklist';
const guidePath = '/resources/software-engineering-interview-prep';
const articleTitle = 'A simple website maintenance checklist';
const guideTitle = 'Software engineering interview prep';
const articleSummary = 'A short monthly routine to keep your site readable, reliable, and easy to use.';
const guideSummary = 'A practical guide to coding exercises, project walkthroughs, and mock interviews.';
function card(type, title, summary, path) {
  return `<article class="option-card"><p class="eyebrow">${type}</p><h3><a href="${path}">${title}</a></h3><p>${summary}</p><p>Soft Web Services</p></article>`;
}
function blogIndex() {
  return layout('Blog & resources', 'Practical articles and learning guides from Soft Web Services.', '/blog',
    `<div class="wrap"><section class="detail-hero"><p class="eyebrow">Soft Web Services</p><h1>Blog &amp; resources</h1><p class="page-lead">Practical advice for your website and guides for your next learning goal.</p></section><section class="detail-section"><p class="eyebrow">Latest post</p><h2>From the blog</h2>${card('Article', articleTitle, articleSummary, articlePath)}</section><section class="detail-section"><h2>All posts</h2><div class="options-grid">${card('Article', articleTitle, articleSummary, articlePath)}${card('Guide', guideTitle, guideSummary, guidePath)}</div></section></div>`);
}
function blogDetail(path) {
  const route = path.replace(/\/$/, '');
  if (route === articlePath) return layout(articleTitle, articleSummary, articlePath,
    `<div class="wrap"><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/blog">Back to Blog</a></nav><article><header class="detail-hero"><p class="eyebrow">Article</p><h1>${articleTitle}</h1><p class="page-lead">${articleSummary}</p><p>By Soft Web Services</p></header><section class="detail-section"><h2>Test the tasks customers rely on</h2><p>On your phone, open the home page and follow the main links. Submit a test inquiry and make sure the confirmation and follow-up reach the right people.</p><h2>Review content and updates</h2><p>Check your hours, prices, and contact details. Take a backup before applying software updates and verify the main pages afterward.</p><h2>Leave a record</h2><p>Write down what you checked, what changed, and who owns anything still outstanding. Set a date to check again.</p></section></article></div>`);
  if (route === guidePath) return layout(guideTitle, guideSummary, guidePath,
    `<div class="wrap"><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/blog">Blog &amp; resources</a><span aria-hidden="true">/</span><a href="/services/interview-preparation">Interview Preparation</a></nav><article><header class="detail-hero"><p class="eyebrow">Free guide</p><h1>${guideTitle}</h1><p class="page-lead">${guideSummary}</p></header><nav class="service-jumps" aria-label="Guide topics"><a href="#coding">Coding practice</a><a href="#projects">Project walkthrough</a><a href="#mock">Mock interview</a></nav><section class="detail-section" id="coding"><h2>Coding practice</h2><p>State your assumptions, work through a small example, and explain a simple solution before optimizing. Test empty inputs, duplicates, and other relevant edge cases.</p></section><section class="detail-section" id="projects"><h2>Project walkthrough</h2><p>Pick one project. Explain the problem, what you owned, one tradeoff you made, and what you learned from the outcome.</p></section><section class="detail-section" id="mock"><h2>Mock interview</h2><p>Practice aloud with a time limit. Ask for feedback on both your reasoning and how clearly you explained it.</p><a class="button dark" href="/services/interview-preparation#packages">Explore mock interview options</a></section></article></div>`);
  return null;
}
module.exports = { blogIndex, blogDetail };
