/* ============================================================
   CONFIG — yeh file aapko edit karni hai
   Supabase project banane ke baad, yahan apna URL aur
   anon/public key paste karein. (Setup guide README.md mein hai.)
   ============================================================ */

const SUPABASE_URL = "PASTE_YOUR_SUPABASE_URL_HERE";
const SUPABASE_ANON_KEY = "PASTE_YOUR_SUPABASE_ANON_KEY_HERE";

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
