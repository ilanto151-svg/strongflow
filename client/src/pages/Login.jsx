import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import api from '../utils/api';

// Screen IDs: role | t-setup | t-login | t-forgot | t-reset | patient
export default function Login() {
  const { login } = useAuth();
  const navigate   = useNavigate();

  const [screen, setScreen] = useState('role');
  const [isSetup, setIsSetup] = useState(false);
  const [resetToken, setResetToken]   = useState('');

  // Form state
  const [email, setEmail]     = useState('');
  const [pw, setPw]           = useState('');
  const [pw2, setPw2]         = useState('');
  const [phone, setPhone]     = useState('');
  const [pinStep, setPinStep] = useState(null);   // null | 'set' | 'enter'
  const [pin, setPin]         = useState('');
  const [pin2, setPin2]       = useState('');
  const [error, setError]     = useState('');
  const [success, setSuccess] = useState('');
  const [showPw, setShowPw]   = useState(false);
  const [showPw2, setShowPw2] = useState(false);
  const [loading, setLoading] = useState(false);

  // Check URL for reset token and therapist setup status
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rt = params.get('reset');
    if (rt) {
      window.history.replaceState({}, '', window.location.pathname);
      setResetToken(rt);
      setScreen('t-reset');
      return;
    }
    api.get('/auth/therapist/status')
      .then(r => {
        setIsSetup(r.data.isSetup);
        setEmail(r.data.email || '');
      })
      .catch(() => {});
  }, []);

  function go(s) { setError(''); setSuccess(''); setScreen(s); }

  // ── Therapist setup ───────────────────────────────────────────────────────
  async function handleSetup() {
    if (!email || !email.includes('@')) return setError('Please enter a valid email address.');
    if (pw.length < 6) return setError('Password must be at least 6 characters.');
    if (pw !== pw2) return setError('Passwords do not match.');
    setLoading(true);
    try {
      const r = await api.post('/auth/therapist/setup', { email, password: pw });
      login(r.data.token, { id: 't1', name: r.data.name, role: 'therapist' });
      navigate('/therapist');
    } catch (e) { setError(e.response?.data?.error || 'Setup failed'); }
    finally { setLoading(false); }
  }

  // ── Therapist login ───────────────────────────────────────────────────────
  async function handleLogin() {
    if (!pw) return setError('Please enter your password.');
    setLoading(true);
    try {
      const r = await api.post('/auth/therapist/login', { password: pw });
      login(r.data.token, { id: 't1', name: r.data.name, role: 'therapist' });
      navigate('/therapist');
    } catch (e) { setError(e.response?.data?.error || 'Login failed'); }
    finally { setLoading(false); }
  }

  // ── Forgot password ───────────────────────────────────────────────────────
  async function handleForgot() {
    setLoading(true);
    setError(''); setSuccess('');
    try {
      // The server emails the reset link itself; the link is never shown in the browser.
      const r = await api.post('/auth/therapist/forgot');
      setSuccess(`✅ A reset link was sent to ${r.data.email || 'your email'}. It is valid for 1 hour.`);
    } catch (e) { setError(e.response?.data?.error || 'Failed'); }
    finally { setLoading(false); }
  }

  // ── Reset password ────────────────────────────────────────────────────────
  async function handleReset() {
    if (pw.length < 6) return setError('Password must be at least 6 characters.');
    if (pw !== pw2) return setError('Passwords do not match.');
    setLoading(true);
    try {
      await api.post('/auth/therapist/reset', { token: resetToken, password: pw });
      setPw(''); setPw2('');
      setError('');
      setSuccess('✅ Password updated. Please sign in.');
      go('t-login');
    } catch (e) { setError(e.response?.data?.error || 'Reset failed'); }
    finally { setLoading(false); }
  }

  // ── Patient phone login ───────────────────────────────────────────────────
  // Step 1: phone. The server answers whether this patient sets a new code or enters theirs.
  async function handlePhone() {
    if (!phone) return setError('Please enter your phone number.');
    if (phone.replace(/\D/g,'').length < 7) return setError('Please enter a valid phone number.');
    setLoading(true); setError(''); setSuccess('');
    try {
      const r = await api.post('/auth/patient/login', { phone });
      if (r.data.token) {   // older server without codes
        login(r.data.token, { id: r.data.id, name: r.data.name, role: 'patient', patientId: r.data.id });
        navigate('/patient');
        return;
      }
      setPin(''); setPin2('');
      setPinStep(r.data.needPin === 'set' ? 'set' : 'enter');
    } catch (e) { setError(e.response?.data?.error || 'Phone not found'); }
    finally { setLoading(false); }
  }

  // Step 2: the 4-digit code (chosen now, or entered).
  async function handlePin() {
    if (!/^\d{4}$/.test(pin)) return setError('Please enter 4 digits.');
    if (pinStep === 'set' && pin !== pin2) return setError('The two codes are not the same.');
    setLoading(true); setError('');
    try {
      const r = await api.post('/auth/patient/login', { phone, pin });
      login(r.data.token, { id: r.data.id, name: r.data.name, role: 'patient', patientId: r.data.id });
      navigate('/patient');
    } catch (e) { setError(e.response?.data?.error || 'Login failed'); }
    finally { setLoading(false); }
  }

  async function handleForgotPin() {
    setLoading(true); setError('');
    try {
      await api.post('/auth/patient/forgot-pin', { phone });
      setSuccess('Your therapist got a message and will reset your code. Then you can choose a new one here.');
    } catch (e) { setError(e.response?.data?.error || 'Could not send the request'); }
    finally { setLoading(false); }
  }

  const PwEye = ({ show, toggle }) => (
    <button type="button" className="pw-eye" onClick={toggle}>{show ? '🙈' : '👁'}</button>
  );

  return (
    <div id="screen-login">
      <div className="splash-card">
        <div style={{ display:'flex', flexDirection:'column', alignItems:'center', gap:10 }}>
          <img src="/strongflow.jpg" alt="StrongFlow" style={{ width:80, height:80, borderRadius:18, objectFit:'cover', boxShadow:'0 4px 16px rgba(0,0,0,0.25)' }} />
          <div className="splash-title">StrongFlow</div>
          <div className="splash-sub">Remote Exercise Care Platform</div>
        </div>

        {/* ── Role picker ────────────────────────────────────────────── */}
        {screen === 'role' && (
          <div>
            <div className="splash-prompt">Who are you?</div>
            <button className="role-card" onClick={() => { setError(''); go(isSetup ? 't-login' : 't-setup'); }}>
              <div className="role-icon t">🩺</div>
              <div><div className="role-title">Therapist</div><div className="role-desc">Build exercise plans and manage your patients</div></div>
            </button>
            <button className="role-card" onClick={() => go('patient')}>
              <div className="role-icon p">🌿</div>
              <div><div className="role-title">Patient</div><div className="role-desc">View your plan and complete your daily check-in</div></div>
            </button>
          </div>
        )}

        {/* ── Therapist first-time setup ─────────────────────────────── */}
        {screen === 't-setup' && (
          <div>
            <div className="splash-prompt" style={{ marginBottom:4 }}>Set up your account</div>
            <div style={{ color:'rgba(255,255,255,.45)', fontSize:13, textAlign:'center', marginBottom:18 }}>First time here — create a password to secure your dashboard</div>
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <input className="auth-field" type="email" placeholder="Your email address (for password resets)" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" />
              <div className="pw-toggle">
                <input className="auth-field" type={showPw?'text':'password'} placeholder="Choose a password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => e.key==='Enter' && handleSetup()} autoComplete="new-password" />
                <PwEye show={showPw} toggle={() => setShowPw(p => !p)} />
              </div>
              <div className="pw-toggle">
                <input className="auth-field" type={showPw2?'text':'password'} placeholder="Confirm password" value={pw2} onChange={e => setPw2(e.target.value)} onKeyDown={e => e.key==='Enter' && handleSetup()} autoComplete="new-password" />
                <PwEye show={showPw2} toggle={() => setShowPw2(p => !p)} />
              </div>
              <div className="auth-error">{error}</div>
              <button className="auth-btn" onClick={handleSetup} disabled={loading}>{loading ? 'Creating…' : 'Create Account →'}</button>
            </div>
          </div>
        )}

        {/* ── Therapist login ────────────────────────────────────────── */}
        {screen === 't-login' && (
          <div>
            <div className="splash-prompt" style={{ marginBottom:4 }}>Therapist Sign In</div>
            <div style={{ color:'rgba(255,255,255,.45)', fontSize:13, textAlign:'center', marginBottom:18 }}>Enter your password to access the dashboard</div>
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <div className="pw-toggle">
                <input className="auth-field" type={showPw?'text':'password'} placeholder="Password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => e.key==='Enter' && handleLogin()} autoComplete="current-password" autoFocus />
                <PwEye show={showPw} toggle={() => setShowPw(p => !p)} />
              </div>
              <div className="auth-error" style={success ? { color:'#86efac' } : {}}>{error || success}</div>
              <button className="auth-btn" onClick={handleLogin} disabled={loading}>{loading ? 'Signing in…' : 'Sign In →'}</button>
              <div style={{ textAlign:'center', marginTop:4 }}>
                <button className="auth-link" onClick={() => go('t-forgot')}>Forgot password?</button>
              </div>
            </div>
            <button className="back-btn" onClick={() => go('role')}>← Back</button>
          </div>
        )}

        {/* ── Forgot password ────────────────────────────────────────── */}
        {screen === 't-forgot' && (
          <div>
            <div className="splash-prompt" style={{ marginBottom:4 }}>Reset Password</div>
            <div style={{ color:'rgba(255,255,255,.45)', fontSize:13, textAlign:'center', marginBottom:18 }}>A reset link will be sent to your registered email</div>
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <div className="auth-error" style={{ color:'rgba(255,255,255,.55)', minHeight:0 }}>{email ? `Reset link will be sent to: ${email}` : 'No email address on file.'}</div>
              <button className="auth-btn" onClick={handleForgot} disabled={loading}>{loading ? 'Sending…' : 'Send Reset Link →'}</button>
              <div className="auth-error">{error}</div>
              <div className="auth-success">{success}</div>
            </div>
            <button className="back-btn" onClick={() => go('t-login')}>← Back to sign in</button>
          </div>
        )}

        {/* ── Reset password ─────────────────────────────────────────── */}
        {screen === 't-reset' && (
          <div>
            <div className="splash-prompt" style={{ marginBottom:4 }}>Create New Password</div>
            <div style={{ color:'rgba(255,255,255,.45)', fontSize:13, textAlign:'center', marginBottom:18 }}>Enter and confirm your new password</div>
            <div style={{ display:'flex', flexDirection:'column', gap:12 }}>
              <div className="pw-toggle">
                <input className="auth-field" type={showPw?'text':'password'} placeholder="New password" value={pw} onChange={e => setPw(e.target.value)} autoFocus />
                <PwEye show={showPw} toggle={() => setShowPw(p => !p)} />
              </div>
              <div className="pw-toggle">
                <input className="auth-field" type={showPw2?'text':'password'} placeholder="Confirm new password" value={pw2} onChange={e => setPw2(e.target.value)} onKeyDown={e => e.key==='Enter' && handleReset()} />
                <PwEye show={showPw2} toggle={() => setShowPw2(p => !p)} />
              </div>
              <div className="auth-error">{error}</div>
              <button className="auth-btn" onClick={handleReset} disabled={loading}>{loading ? 'Saving…' : 'Set New Password →'}</button>
            </div>
          </div>
        )}

        {/* ── Patient phone login ────────────────────────────────────── */}
        {screen === 'patient' && pinStep && (
          <div>
            <div className="splash-prompt" style={{ marginBottom:4 }}>
              {pinStep === 'set' ? 'Choose a 4-digit code' : 'Enter your 4-digit code'}
            </div>
            <div style={{ color:'rgba(255,255,255,.45)', fontSize:13, textAlign:'center', marginBottom:18 }}>
              {pinStep === 'set' ? 'You will use it to sign in. Type it twice.' : 'The code you chose when you first signed in'}
            </div>
            <div className="phone-login-wrap">
              <input
                className="phone-field" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4}
                placeholder="••••" aria-label="Code"
                value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                onKeyDown={e => e.key==='Enter' && handlePin()}
                autoFocus autoComplete={pinStep === 'set' ? 'new-password' : 'current-password'}
                style={{ textAlign:'center', letterSpacing:8, fontSize:22 }}
              />
              {pinStep === 'set' && (
                <input
                  className="phone-field" type="password" inputMode="numeric" pattern="[0-9]*" maxLength={4}
                  placeholder="••••" aria-label="Code again"
                  value={pin2} onChange={e => setPin2(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  onKeyDown={e => e.key==='Enter' && handlePin()}
                  autoComplete="new-password"
                  style={{ textAlign:'center', letterSpacing:8, fontSize:22 }}
                />
              )}
              <div className="phone-error">{error}</div>
              {success && <div style={{ color:'#86efac', fontSize:13, textAlign:'center' }}>{success}</div>}
              <button className="phone-login-btn" onClick={handlePin} disabled={loading}>
                {loading ? 'Checking…' : (pinStep === 'set' ? 'Save code and sign in →' : 'Sign in →')}
              </button>
              {pinStep === 'enter' && (
                <button type="button" className="back-btn" style={{ marginTop:0 }} onClick={handleForgotPin} disabled={loading}>
                  Forgot my code
                </button>
              )}
            </div>
            <button className="back-btn" onClick={() => { setPinStep(null); setError(''); setSuccess(''); }}>← Back</button>
          </div>
        )}

        {screen === 'patient' && !pinStep && (
          <div>
            <div className="splash-prompt" style={{ marginBottom:4 }}>Enter your phone number</div>
            <div style={{ color:'rgba(255,255,255,.45)', fontSize:13, textAlign:'center', marginBottom:18 }}>Your therapist has registered you with this number</div>
            <div className="phone-login-wrap">
              <div className="phone-input-row">
                <div className="phone-prefix">📱</div>
                <input
                  className="phone-field" type="tel"
                  placeholder="e.g. 050-123-4567"
                  value={phone} onChange={e => setPhone(e.target.value)}
                  onKeyDown={e => e.key==='Enter' && handlePhone()}
                  autoFocus autoComplete="tel"
                />
              </div>
              <div className="phone-error">{error}</div>
              <button className="phone-login-btn" onClick={handlePhone} disabled={loading}>
                {loading ? 'Looking up…' : 'Access My Program →'}
              </button>
            </div>
            <button className="back-btn" onClick={() => go('role')}>← Back</button>
          </div>
        )}
      </div>
    </div>
  );
}
