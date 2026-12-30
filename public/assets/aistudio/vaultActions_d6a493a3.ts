// แก้ path ให้ตรงกับไฟล์ที่สร้าง supabase client ในโปรเจกต์
import { supabase } from './supabaseClient';

const ADMIN_EMAIL = 'oterobot@gmail.com';
const CLIENT_KEY = 'vault:clientId';
const LIKES_KEY = 'vault:likes';
const BOOKMARKS_KEY = 'vault:bookmarks';

// ---------- localStorage ----------
function readSet(key: string): Set<string> {
  try {
    return new Set<string>(JSON.parse(localStorage.getItem(key) ?? '[]'));
  } catch {
    return new Set<string>();
  }
}

function writeSet(key: string, value: Set<string>) {
  try {
    localStorage.setItem(key, JSON.stringify([...value]));
  } catch {
    /* storage ถูกปิด */
  }
}

let memoryClientId = '';
function getClientId(): string {
  try {
    const saved = localStorage.getItem(CLIENT_KEY);
    if (saved) return saved;
  } catch {
    /* ใช้ค่าในหน่วยความจำ */
  }
  memoryClientId ||= crypto.randomUUID();
  try {
    localStorage.setItem(CLIENT_KEY, memoryClientId);
  } catch {
    /* storage ถูกปิด */
  }
  return memoryClientId;
}

// ---------- ยอดวิว (นับครั้งเดียวต่อรายการต่อแท็บ) ----------
const viewed = new Set<string>();

export async function incrementItemView(itemId: string): Promise<number | null> {
  const key = `vault:viewed:${itemId}`;
  try {
    if (sessionStorage.getItem(key)) return null;
  } catch {
    /* ใช้ Set แทน */
  }
  if (viewed.has(itemId)) return null;
  viewed.add(itemId);

  const { data, error } = await supabase.rpc('increment_vault_view', {
    target_item_id: itemId,
  });
  if (error) {
    viewed.delete(itemId);
    console.error('view:', error);
    return null;
  }
  try {
    sessionStorage.setItem(key, '1');
  } catch {
    /* ignore */
  }
  return data;
}

// ---------- ไลก์ ----------
export const isLiked = (itemId: string) => readSet(LIKES_KEY).has(itemId);

export async function setItemLike(itemId: string, liked: boolean): Promise<number | null> {
  const { data, error } = await supabase.rpc('set_vault_like', {
    target_item_id: itemId,
    client_id: getClientId(),
    liked,
  });
  if (error) {
    console.error('like:', error);
    return null;
  }
  const likes = readSet(LIKES_KEY);
  if (liked) likes.add(itemId);
  else likes.delete(itemId);
  writeSet(LIKES_KEY, likes);
  return data;
}

// ---------- บุ๊กมาร์ก (ล็อกอิน = ซิงก์ตามบัญชี, guest = เก็บในเครื่อง) ----------
async function getUserId(): Promise<string | undefined> {
  const { data: { session } } = await supabase.auth.getSession();
  return session?.user.id;
}

export async function loadBookmarks(): Promise<Set<string>> {
  const local = readSet(BOOKMARKS_KEY);
  const userId = await getUserId();
  if (!userId) return local;

  // ย้ายบุ๊กมาร์กที่กดไว้ตอนเป็น guest เข้าบัญชี
  if (local.size > 0) {
    const { data: items, error } = await supabase
      .from('vault_items').select('id').in('id', [...local]);
    if (!error) {
      const rows = (items ?? []).map((i) => ({ user_id: userId, item_id: i.id }));
      const result = await supabase
        .from('vault_bookmarks')
        .upsert(rows, { onConflict: 'user_id,item_id', ignoreDuplicates: true });
      if (!result.error) writeSet(BOOKMARKS_KEY, new Set());
    }
  }

  const { data, error } = await supabase.from('vault_bookmarks').select('item_id');
  if (error) {
    console.error('bookmarks:', error);
    return local;
  }
  return new Set<string>(data.map((r) => r.item_id));
}

export async function setBookmark(itemId: string, saved: boolean): Promise<boolean> {
  const userId = await getUserId();
  if (!userId) {
    const marks = readSet(BOOKMARKS_KEY);
    if (saved) marks.add(itemId);
    else marks.delete(itemId);
    writeSet(BOOKMARKS_KEY, marks);
    return true;
  }

  const table = supabase.from('vault_bookmarks');
  const { error } = saved
    ? await table.upsert(
        { user_id: userId, item_id: itemId },
        { onConflict: 'user_id,item_id', ignoreDuplicates: true },
      )
    : await table.delete().eq('user_id', userId).eq('item_id', itemId);
  if (error) console.error('bookmark:', error);
  return !error;
}

// ---------- คอมเมนต์ (Google, Magic Link, guest) ----------
export async function addComment(itemId: string, content: string, guestName = 'Guest') {
  const { data: { session } } = await supabase.auth.getSession();
  const user = session?.user;
  const email = user?.email ?? '';

  return supabase.from('vault_comments').insert({
    id: crypto.randomUUID(),
    item_id: itemId,
    content,
    author_name: user?.user_metadata?.full_name || email.split('@')[0] || guestName,
    author_avatar: user?.user_metadata?.avatar_url ?? '',
    author_email: email,
    // เช็คจาก provider จริง ไม่ดูจาก @gmail.com
    is_google_user: user?.app_metadata?.provider === 'google',
    is_admin: email.toLowerCase() === ADMIN_EMAIL,
    likes: 0,
  });
}
