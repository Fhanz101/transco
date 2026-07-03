/* ============================================================
   TRANSCOLINK ENTERPRISE — Supabase connection config
   Safe to expose in frontend code: this is the public "anon" key,
   not an admin/secret key. Row Level Security (see setup.sql)
   controls what it's actually allowed to read/write.
   ============================================================ */

const SUPABASE_URL = 'https://tvjmvuymoqxthbrtsvai.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR2am12dXltb3F4dGhicnRzdmFpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODI5Nzk5NDcsImV4cCI6MjA5ODU1NTk0N30.2GTM8z2HezrA3MWQrZmAbbBd-0ou_cyx8Q8CFOrh7RU';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
