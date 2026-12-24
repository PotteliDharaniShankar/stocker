import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Database,
  KeyRound,
  Lock,
  RotateCcw,
  Server,
  Shield,
  Terminal,
} from 'lucide-react';
import type { FeedbackTicket, UserProfile } from '../lib/types';
import { api, ApiError } from '../lib/api';
import { getAuthProviders } from '../lib/firebaseStore';

const ABOUT_STUDIO_IMG = '/src/assets/images/stocker_about_studio_1797849263567.jpg';

interface ProfilePageProps {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onWalletReset: () => Promise<void>;
}

export function ProfilePage({ user, onUserUpdated, onWalletReset }: ProfilePageProps) {
  const [fullName, setFullName] = useState(user.fullName);
  const [riskProfile, setRiskProfile] = useState<UserProfile['riskProfile']>(user.riskProfile);
  const [emailAlerts, setEmailAlerts] = useState(user.emailAlerts);
  const [priceAlerts, setPriceAlerts] = useState(user.priceAlerts);
  const [saving, setSaving] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [changingPw, setChangingPw] = useState(false);

  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    setSaving(true);
    try {
      const res = await api.updateProfile({ fullName, riskProfile, emailAlerts, priceAlerts });
      onUserUpdated(res.user);
      setProfileMsg({ type: 'ok', text: 'Profile preferences saved.' });
    } catch (err) {
      setProfileMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to save profile.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPassword.length < 8) {
      setPwMsg({ type: 'err', text: 'New password must be at least 8 characters long.' });
      return;
    }
    setChangingPw(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setPwMsg({ type: 'ok', text: 'Password updated successfully.' });
    } catch (err) {
      setPwMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Password update failed.',
      });
    } finally {
      setChangingPw(false);
    }
  };

  const handleResetWallet = async () => {
    setResetting(true);
    try {
      await api.resetWallet();
      await onWalletReset();
      setResetConfirmOpen(false);
      setProfileMsg({ type: 'ok', text: 'Virtual wallet reset to ₹1,00,000.00.' });
    } catch (err) {
      setProfileMsg({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Reset failed.',
      });
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="surface-panel rounded-xl p-6 lg:col-span-7">
        <h2 className="text-base font-semibold text-white">Account Details &amp; Preferences</h2>
        <p className="mt-1 text-xs text-slate-400">
          Member ID: <span className="font-mono">{user.id}</span> · Role: {user.role} · Joined{' '}
          {new Date(user.createdAt).toLocaleDateString('en-IN', { dateStyle: 'medium' })}
        </p>

        {profileMsg && (
          <div
            className={`mt-4 flex items-center gap-2 rounded-lg p-3 text-xs ${
              profileMsg.type === 'ok'
                ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border border-red-500/40 bg-red-500/10 text-red-300'
            }`}
          >
            {profileMsg.type === 'ok' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <span>{profileMsg.text}</span>
          </div>
        )}

        <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
          <div>
            <label htmlFor="prof-name" className="block text-xs font-medium text-slate-300">
              Full Name
            </label>
            <input
              id="prof-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="prof-email" className="block text-xs font-medium text-slate-300">
              Email Address (read-only)
            </label>
            <input
              id="prof-email"
              type="email"
              disabled
              value={user.email}
              className="mt-1.5 w-full rounded-lg border border-slate-800 bg-[#070C18] px-3 py-2 text-sm text-slate-400"
            />
          </div>

          <div>
            <label htmlFor="prof-risk" className="block text-xs font-medium text-slate-300">
              Learning Risk Profile
            </label>
            <select
              id="prof-risk"
              value={riskProfile}
              onChange={(e) => setRiskProfile(e.target.value as UserProfile['riskProfile'])}
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            >
              <option value="Conservative">Conservative</option>
              <option value="Balanced">Balanced</option>
              <option value="Growth">Growth</option>
            </select>
          </div>

          <div className="space-y-2.5 pt-2">
            <label className="flex items-center gap-3 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={emailAlerts}
                onChange={(e) => setEmailAlerts(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-[#080E1E] text-blue-600"
              />
              Portfolio summary digest preference
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-300">
              <input
                type="checkbox"
                checked={priceAlerts}
                onChange={(e) => setPriceAlerts(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-[#080E1E] text-blue-600"
              />
              Watchlist volatility alert preference
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="electric-gradient rounded-lg px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </form>
      </div>

      <div className="space-y-6 lg:col-span-5">
        <div className="surface-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Change Password</h2>
          {getAuthProviders().includes('password') ? (
            <>
              {pwMsg && (
                <div
                  className={`mt-3 rounded-lg p-3 text-xs ${
                    pwMsg.type === 'ok'
                      ? 'border border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border border-red-500/40 bg-red-500/10 text-red-300'
                  }`}
                >
                  {pwMsg.text}
                </div>
              )}
              <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
                <div>
                  <label htmlFor="curr-pw" className="block text-xs font-medium text-slate-300">
                    Current Password
                  </label>
                  <input
                    id="curr-pw"
                    type="password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="new-pw" className="block text-xs font-medium text-slate-300">
                    New Password
                  </label>
                  <input
                    id="new-pw"
                    type="password"
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  disabled={changingPw}
                  className="w-full rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                >
                  {changingPw ? 'Updating...' : 'Update Password'}
                </button>
              </form>
            </>
          ) : (
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              You are signed in with Google Sign-In. To change your password, manage your security
              settings directly in your Google Account.
            </p>
          )}
        </div>

        <div className="surface-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Reset Simulation Wallet</h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            Clear your current holdings and restore your virtual cash balance back to ₹1,00,000.00
            to restart practice trading. A RESET entry is logged in your transaction ledger.
          </p>
          {!resetConfirmOpen ? (
            <button
              type="button"
              onClick={() => setResetConfirmOpen(true)}
              className="mt-4 inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs font-semibold text-red-300 hover:bg-red-500/20"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Wallet to ₹1,00,000
            </button>
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={resetting}
                onClick={handleResetWallet}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-50"
              >
                {resetting ? 'Resetting...' : 'Confirm Reset'}
              </button>
              <button
                type="button"
                onClick={() => setResetConfirmOpen(false)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const AWS_SERVICES = [
  {
    name: 'AWS Elastic Beanstalk',
    role: 'Flask Application Hosting',
    detail: 'Automates EC2 provisioning, Gunicorn WSGI serving, health checks, load balancing, and environment scaling for the Python Flask app.',
    icon: Server,
  },
  {
    name: 'Amazon DynamoDB',
    role: 'NoSQL Application Database',
    detail: 'Stores Users, Wallets, Stocks, Holdings, Transactions, and Watchlists with partition/sort keys and atomic transact_write_items updates.',
    icon: Database,
  },
  {
    name: 'Amazon Cognito',
    role: 'Authentication & User Pools',
    detail: 'Provides managed sign-up, MFA-ready login, and JWT issuance in production, paired with a salted Werkzeug password fallback in local dev.',
    icon: Lock,
  },
  {
    name: 'Amazon S3',
    role: 'Static Assets & Media',
    detail: 'Offloads images, CSS, JS bundles, and exported reports outside Flask compute instances for low-latency durable delivery.',
    icon: Cloud,
  },
  {
    name: 'Amazon CloudWatch',
    role: 'Logging & Monitoring',
    detail: 'Captures structured request logs, trade audit events, HTTP 5xx alarms, and CPU utilization metrics across Elastic Beanstalk nodes.',
    icon: Terminal,
  },
  {
    name: 'AWS IAM & SSM Parameter Store',
    role: 'Least-Privilege Security & Secrets',
    detail: 'Replaces hardcoded credentials with EC2 instance IAM roles and encrypted runtime configuration pulled from Systems Manager.',
    icon: KeyRound,
  },
];

const TEAM_MEMBERS = [
  { role: 'Team Lead & Cloud Architect', area: 'AWS architecture, Elastic Beanstalk, IAM policy, project integration' },
  { role: 'Backend Engineer (Flask APIs)', area: 'Application factory, REST routes, CSRF & input validation' },
  { role: 'Database Engineer (DynamoDB)', area: 'PK/SK schema design, atomic transactions, idempotency protection' },
  { role: 'Frontend Engineer (UI & Charts)', area: 'Responsive dark-navy interface, Chart.js visualizations, accessibility' },
  { role: 'Auth & Security Engineer', area: 'Cognito adapter, salted password hashing, session hardening' },
  { role: 'QA, Testing & Documentation', area: 'Automated test suite, Windows PowerShell setup & Cloud Practitioner guide' },
];

export function AboutPage({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={isAuthenticated ? 'space-y-8' : 'mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8 space-y-10'}>
      <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
        <div className="flex flex-col justify-center lg:col-span-6">
          <p className="text-xs font-semibold text-blue-400">About STOCKER</p>
          <h1 className="mt-2 font-display text-3xl font-bold text-white sm:text-4xl">
            Cloud-based trading education built for real engineering rigor.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-slate-300">
            STOCKER is an educational stock trading simulation designed for a six-member college
            team and AWS Cloud Practitioner demonstrations. Learners explore Indian NSE equities,
            execute simulated buy and sell trades with ₹1,00,000 in virtual capital, and track
            realized and unrealized returns without risking real money.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">
            The repository also contains a complete Python Flask + AWS deliverable bundle inside{' '}
            <span className="font-mono text-slate-200">/flask-aws</span> featuring templates,
            DynamoDB transactional repositories, IAM policies, Elastic Beanstalk configs, pytest
            cases, and exact Windows PowerShell commands.
          </p>
        </div>
        <div className="lg:col-span-6">
          <div className="h-full overflow-hidden rounded-xl border border-slate-700/50 bg-[#0B1325]">
            {!imgFailed ? (
              <img
                src={ABOUT_STUDIO_IMG}
                alt="University computer science team collaborating at laptops inside a sunlit modern studio"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="h-full min-h-[260px] w-full object-cover"
              />
            ) : (
              <div className="flex h-full min-h-[260px] w-full items-center justify-center bg-[#0B1325]">
                <Shield className="h-12 w-12 text-blue-400" />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Request flow diagram */}
      <div className="surface-panel rounded-xl p-6 sm:p-8">
        <h2 className="font-display text-xl font-bold text-white">AWS Architecture Flow</h2>
        <p className="mt-1 text-sm text-slate-400">
          Reference deployment pipeline implemented in the <span className="font-mono text-slate-300">/flask-aws</span> codebase.
        </p>
        <div className="mt-6 grid grid-cols-1 gap-3 md:grid-cols-5">
          {[
            ['1. User Browser', 'HTTPS UI + Chart.js'],
            ['2. Amazon Cognito', 'Auth & JWT Verification'],
            ['3. Elastic Beanstalk', 'Python Flask + Gunicorn'],
            ['4. Amazon DynamoDB', 'Atomic TransactWriteItems'],
            ['5. CloudWatch + S3', 'Logs, Metrics & Assets'],
          ].map(([title, sub]) => (
            <div key={title} className="rounded-lg border border-slate-700/70 bg-[#080E1E] p-4">
              <p className="text-sm font-semibold text-white">{title}</p>
              <p className="mt-1 text-xs text-slate-400">{sub}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Service-by-service justification */}
      <div>
        <h2 className="font-display text-xl font-bold text-white">Why Each AWS Service Is Used</h2>
        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {AWS_SERVICES.map((svc) => {
            const Icon = svc.icon;
            return (
              <div key={svc.name} className="surface-panel rounded-xl p-5">
                <Icon className="h-5 w-5 text-blue-400" />
                <h3 className="mt-3 text-base font-semibold text-white">{svc.name}</h3>
                <p className="text-xs font-medium text-blue-300/90">{svc.role}</p>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{svc.detail}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* 6-Member Team Structure */}
      <div className="surface-panel rounded-xl p-6 sm:p-8">
        <h2 className="font-display text-xl font-bold text-white">Six-Member Project Team Roles</h2>
        <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {TEAM_MEMBERS.map((member, idx) => (
            <div key={member.role} className="border-t border-slate-700/70 pt-4">
              <p className="font-mono text-xs text-slate-500">Member 0{idx + 1}</p>
              <h3 className="mt-1 text-sm font-semibold text-white">{member.role}</h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{member.area}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

interface ContactPageProps {
  user: UserProfile | null;
}

export function ContactPage({ user }: ContactPageProps) {
  const [name, setName] = useState(user?.fullName ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState<FeedbackTicket['category']>('Support');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedTicket, setSubmittedTicket] = useState<FeedbackTicket | null>(null);
  const [myTickets, setMyTickets] = useState<FeedbackTicket[]>([]);

  useEffect(() => {
    if (!user) return;
    api
      .getMyTickets()
      .then((res) => setMyTickets(res.tickets))
      .catch(() => {});
  }, [user]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmittedTicket(null);
    if (name.trim().length < 2) {
      setError('Please enter your name.');
      return;
    }
    if (!email.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (subject.trim().length < 3) {
      setError('Please enter a brief subject.');
      return;
    }
    if (message.trim().length < 10) {
      setError('Please provide at least 10 characters in your message.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitFeedback({
        name: name.trim(),
        email: email.trim(),
        subject: subject.trim(),
        category,
        message: message.trim(),
      });
      setSubmittedTicket(res.ticket);
      setMyTickets((prev) => [res.ticket, ...prev]);
      setSubject('');
      setMessage('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to send message.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className={user ? 'grid grid-cols-1 gap-6 lg:grid-cols-12' : 'mx-auto grid max-w-6xl grid-cols-1 gap-8 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:px-8'}>
      <div className="surface-panel rounded-xl p-6 sm:p-8 lg:col-span-7">
        <p className="text-xs font-semibold text-blue-400">Support &amp; Feedback</p>
        <h1 className="mt-1 font-display text-2xl font-bold text-white">Contact Us</h1>
        <p className="mt-1.5 text-sm text-slate-400">
          Report simulation issues, share feedback, or send academic evaluation inquiries.
        </p>

        {error && (
          <div className="mt-5 flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-300" role="alert">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {submittedTicket && (
          <div className="mt-5 flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3.5 text-sm text-emerald-200" role="status">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <div>
              <p className="font-semibold text-white">Message received ({submittedTicket.id})</p>
              <p className="mt-0.5 text-xs">
                Thank you. Our admin team can review and respond to your ticket from the Admin Dashboard.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contact-name" className="block text-xs font-medium text-slate-300">
                Your Name
              </label>
              <input
                id="contact-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="contact-email" className="block text-xs font-medium text-slate-300">
                Email Address
              </label>
              <input
                id="contact-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="contact-subject" className="block text-xs font-medium text-slate-300">
                Subject
              </label>
              <input
                id="contact-subject"
                type="text"
                required
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Portfolio calculation question"
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="contact-category" className="block text-xs font-medium text-slate-300">
                Category
              </label>
              <select
                id="contact-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackTicket['category'])}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              >
                <option value="Support">Support</option>
                <option value="Bug Report">Bug Report</option>
                <option value="Feature Request">Feature Request</option>
                <option value="Academic Inquiry">Academic Inquiry</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="contact-message" className="block text-xs font-medium text-slate-300">
              Message
            </label>
            <textarea
              id="contact-message"
              rows={5}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe how we can help..."
              className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#080E1E] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="electric-gradient rounded-lg px-6 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {submitting ? 'Submitting...' : 'Submit Feedback'}
          </button>
        </form>
      </div>

      <div className="space-y-6 lg:col-span-5">
        <div className="surface-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Educational Notice</h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            STOCKER is strictly a virtual trading simulator built for college coursework and AWS
            Cloud Practitioner demonstrations. No real financial advice or live brokerage services
            are offered.
          </p>
        </div>

        {user && (
          <div className="surface-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Your Submitted Tickets</h2>
            {myTickets.length === 0 ? (
              <p className="mt-3 text-xs text-slate-400">No tickets submitted yet.</p>
            ) : (
              <div className="mt-4 divide-y divide-slate-800/70">
                {myTickets.map((t) => (
                  <div key={t.id} className="py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-400">{t.id}</span>
                      <span
                        className={`text-xs font-medium ${
                          t.status === 'Resolved'
                            ? 'text-emerald-400'
                            : t.status === 'In Review'
                            ? 'text-amber-400'
                            : 'text-blue-400'
                        }`}
                      >
                        {t.status}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-white">{t.subject}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{t.category}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
