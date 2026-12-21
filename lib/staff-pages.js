'use strict';
const { sections, limit } = require('./professional-profile');
const { workspaceHeader, workspaceLinks } = require('./workspace-navigation');
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function section([id, title, labels]) {
  const fields = Object.entries(labels);
  return `<section class="panel" id="${id}" data-profile>
    <div class="section-title"><h2>${title}</h2><button class="secondary" aria-label="Edit ${title}" disabled>Edit</button></div>
    <dl class="details">${fields.map(([name, label]) => `<div><dt>${label}</dt><dd data-value="${name}">…</dd></div>`).join('')}</dl>
    <form hidden>
      ${fields.map(([name, label]) => {
        const attrs = `id="field-${name}" name="${name}"`;
        if (name === 'autoScheduling') return `<label><input type="checkbox" ${attrs}> ${label}</label>`;
        const input = name === 'careerGoals' ? `<textarea ${attrs} rows="4" maxlength="${limit(name)}"></textarea>` :
          `<input ${attrs} type="${name === 'portfolio' ? 'url' : 'text'}" maxlength="${limit(name)}">`;
        return `<label for="field-${name}">${label}</label>${input}`;
      }).join('')}
      <button type="submit">Save</button> <button type="button" class="secondary">Cancel</button>
    </form>
    <p role="status"></p>
  </section>`;
}

function profile(member, features) {
  return `<h1>My Profile</h1>
    <section class="panel"><h2>Account access</h2>
      <dl class="details"><div><dt>Verified email</dt><dd>${esc(member.email)}</dd></div>
      <div><dt>Working relationship</dt><dd>${esc(member.relationship || 'None')}</dd></div>
      <div><dt>Assigned roles</dt><dd>${member.roles.map(esc).join(', ') || 'None'}</dd></div></dl>
    </section>
    ${features.publicAccounts ? `<p>All profile details are optional and private. Editing them does not change your access.</p>
      <p id="profile-load" role="status">Loading your profile…</p>
      ${sections.map(section).join('')}<script src="/admin-assets/profile.js?v=2" defer></script>` : ''}`;
}

function workspace(member, features) {
  const actions = {
    '/workspace/profile': 'View my profile',
    '/workspace/events': 'Browse events and attendance',
    '/workspace/scheduling': 'Create and manage meeting polls',
    '/admin/team': 'Manage team access',
    '/admin/inquiries': 'Review service inquiries'
  };
  const links = workspaceLinks(member, features).filter(([path]) => actions[path]);
  if (features.publicEvents && !features.community) links.push(['/events', 'Browse public events']);
  links.push(['/services/interview-preparation', 'Explore interview preparation'], ['/services', 'Browse services']);
  return `<h1>My Workspace</h1><p>Signed in as ${esc(member.email)}</p>
    <div class="dashboard">
      <section class="panel actions"><h2>Quick actions</h2>
        ${links.map(([path, label]) => `<a href="${path}">${actions[path] || label} <span aria-hidden="true">→</span></a>`).join('')}
      </section>
      ${features.publicAccounts ? `<section class="panel"><h2>Professional summary</h2>
        <div id="summary" role="status">Loading your profile…</div>
        <a href="/workspace/profile#experience">Update experience and skills</a></section>` : ''}
      ${features.availability ? `<section id="availability" class="panel"><h2>My availability</h2>
        <p>Check your primary Google calendar for conflicts over the next 14 days. Only you see busy times here. SWS does not read appointment titles.</p>
        <div id="busy-state" role="status"></div><div id="busy-actions" class="filters"></div></section>` : ''}
      ${features.publicEvents ? `<section class="panel"><h2>Upcoming events</h2>
        <div id="upcoming" data-path="${features.community ? '/workspace/events' : '/events'}" role="status">Loading events…</div></section>` : ''}
      ${features.community ? `<section class="panel"><h2>My activity</h2><p id="attendance" role="status">Loading attendance…</p>
        <a href="/workspace/events">View attendance and progress</a></section>` : ''}
    </div>
    <script src="/admin-assets/workspace.js" defer></script>
    ${member.permissions.includes('work:read') ? `<section id="jira-work"><h2>My Work</h2><p id="jira-state" role="status">Checking your Jira connection…</p><div class="filters"><button id="jira-connect" type="button" hidden>Connect Jira</button><button id="jira-refresh" type="button" hidden>Refresh tasks</button><button id="jira-disconnect" type="button" class="secondary" hidden>Disconnect Jira</button></div><div id="jira-tasks"></div><button id="jira-next" type="button" hidden>More tasks</button><p class="muted">Tasks come from Jira. Edit tasks in Jira for now.</p></section><script src="/admin-assets/jira.js" defer></script>` : ''}`;
}

function staffPage(kind, member, features = {}) {
  const team = kind === 'team';
  const body = team ? `<h1>Team &amp; Access</h1><p>Approve members and assign responsibilities. Community members do not need an employment relationship. Employee or Contractor describes the working relationship. Developer describes a responsibility; neither grants customer inquiry access. Product Managers can manage work when task integration is available.</p><form id="invite-form" class="auth-card"><h2>Invite a member</h2><label for="invite-email">Email address</label><input id="invite-email" type="email" maxlength="254" required><label for="invite-relationship">Working relationship</label><select id="invite-relationship"><option value="">Community / no employment relationship</option><option value="employee">Employee</option><option value="contractor">Contractor</option></select><fieldset><legend>Roles</legend><label><input type="checkbox" name="invite-role" value="community-member" checked> Community Member</label><label><input type="checkbox" name="invite-role" value="event-organizer"> Event Organizer</label><label><input type="checkbox" name="invite-role" value="scheduling-organizer"> Scheduling Organizer — own polls (included for approved members)</label><p>All approved staff can access their own workspace.</p><label><input type="checkbox" name="invite-role" value="developer"> Developer</label><label><input type="checkbox" name="invite-role" value="product-manager"> Product Manager</label><label><input type="checkbox" name="invite-role" value="admin"> Administrator — includes customer inquiries and team access</label></fieldset><button type="submit">Approve invitation</button><p>Share the sign-in link with this person. No invitation email is sent. Approval expires after 7 days unless they sign in.</p></form><h2>Team members</h2><div id="team-list"></div><button id="next-page" type="button" hidden>Next page</button>` :
    kind === 'profile' ? profile(member, features) : workspace(member, features);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${team ? 'Team & Access' : kind === 'profile' ? 'My Profile' : 'My Workspace'} | Soft Web Services</title><link rel="icon" href="/assets/brand/sws-favicon.svg?v=sws-2"><link rel="stylesheet" href="/admin-assets/admin.css">${team ? '<script src="/admin-assets/staff.js" defer></script>' : '<link rel="stylesheet" href="/admin-assets/workspace.css">'}</head><body><a class="skip" href="#main">Skip to content</a>${workspaceHeader(member, features, team ? '/admin/team' : kind === 'profile' ? '/workspace/profile' : '/workspace')}<main id="main" class="admin-main"><div id="staff-message" class="message" role="status" aria-live="polite"></div>${body}</main><footer><p>Soft Web Services · Workspace</p></footer></body></html>`;
}
module.exports = { staffPage };
