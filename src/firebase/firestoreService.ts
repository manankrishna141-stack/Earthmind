import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BLUEPRINT_LIMITS,
  type ChatMessage,
  type Conversation,
  type FarmerProfile,
} from '../types/earthmind';
import {
  cleanText,
  isValidFirestoreId,
  sanitizeFarmerProfile,
  sanitizeTechnicalTerms,
} from '../utils/validation';
import { auth, db, handleFirestoreError, OperationType } from './config';

function toMillis(value: unknown): number {
  if (value instanceof Timestamp) {
    return value.toMillis();
  }
  return Date.now();
}

export async function loadFarmerProfile(uid: string): Promise<FarmerProfile | null> {
  if (!uid || !isValidFirestoreId(uid)) return null;
  const path = `farmers/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'farmers', uid));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<FarmerProfile>;
    return sanitizeFarmerProfile({ ...data, uid });
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveFarmerProfile(
  uid: string,
  profile: Partial<FarmerProfile>,
  isNew: boolean
): Promise<FarmerProfile> {
  if (!uid || !isValidFirestoreId(uid) || auth.currentUser?.uid !== uid) {
    throw new Error('Not signed in');
  }
  const safe = sanitizeFarmerProfile({ ...profile, uid });
  const path = `farmers/${uid}`;

  try {
    if (isNew) {
      await setDoc(doc(db, 'farmers', uid), {
        uid,
        name: safe.name,
        preferredLanguage: safe.preferredLanguage,
        state: safe.state,
        district: safe.district,
        village: safe.village,
        mainCrops: safe.mainCrops,
        otherCrops: safe.otherCrops,
        landArea: safe.landArea,
        landUnit: safe.landUnit,
        irrigationMethod: safe.irrigationMethod,
        soilType: safe.soilType,
        experience: safe.experience,
        seasonStage: safe.seasonStage,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'farmers', uid), {
        name: safe.name,
        preferredLanguage: safe.preferredLanguage,
        state: safe.state,
        district: safe.district,
        village: safe.village,
        mainCrops: safe.mainCrops,
        otherCrops: safe.otherCrops,
        landArea: safe.landArea,
        landUnit: safe.landUnit,
        irrigationMethod: safe.irrigationMethod,
        soilType: safe.soilType,
        experience: safe.experience,
        seasonStage: safe.seasonStage,
        updatedAt: serverTimestamp(),
      });
    }
    return safe;
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function listFarmerConversations(uid: string): Promise<Conversation[]> {
  if (!uid || !isValidFirestoreId(uid)) return [];
  const path = `farmers/${uid}/conversations`;
  try {
    const q = query(
      collection(db, 'farmers', uid, 'conversations'),
      where('ownerId', '==', uid),
      orderBy('updatedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        title: String(data.title ?? 'Conversation'),
        language: String(data.language ?? 'en'),
        messageCount: typeof data.messageCount === 'number' ? data.messageCount : 0,
        createdAtMs: toMillis(data.createdAt),
        updatedAtMs: toMillis(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadConversationMessages(
  uid: string,
  conversationId: string
): Promise<ChatMessage[]> {
  if (!uid || !isValidFirestoreId(uid) || !isValidFirestoreId(conversationId)) {
    return [];
  }
  const path = `farmers/${uid}/conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'farmers', uid, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      orderBy('createdAt', 'asc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        role: data.role === 'assistant' ? 'assistant' : 'user',
        text: String(data.text ?? ''),
        language: String(data.language ?? 'en'),
        hasImage: Boolean(data.hasImage),
        ...(data.imageLabel ? { imageLabel: String(data.imageLabel) } : {}),
        technicalTerms: sanitizeTechnicalTerms(data.technicalTerms),
        createdAtMs: toMillis(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createConversationRecord(
  uid: string,
  conversation: { id: string; title: string; language: string }
): Promise<void> {
  if (!uid || !isValidFirestoreId(uid) || !isValidFirestoreId(conversation.id)) return;
  const path = `farmers/${uid}/conversations/${conversation.id}`;
  try {
    await setDoc(doc(db, 'farmers', uid, 'conversations', conversation.id), {
      id: conversation.id,
      ownerId: uid,
      title: cleanText(conversation.title, BLUEPRINT_LIMITS.titleMax) || 'Conversation',
      language: conversation.language,
      messageCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateConversationMeta(
  uid: string,
  conversationId: string,
  updates: { title: string; language: string; messageCount: number }
): Promise<void> {
  if (!uid || !isValidFirestoreId(uid) || !isValidFirestoreId(conversationId)) return;
  const path = `farmers/${uid}/conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'farmers', uid, 'conversations', conversationId), {
      title: cleanText(updates.title, BLUEPRINT_LIMITS.titleMax) || 'Conversation',
      language: updates.language,
      messageCount: Math.max(0, Math.min(500, Math.floor(updates.messageCount))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveMessageRecord(
  uid: string,
  conversationId: string,
  message: ChatMessage
): Promise<void> {
  if (
    !uid ||
    !isValidFirestoreId(uid) ||
    !isValidFirestoreId(conversationId) ||
    !isValidFirestoreId(message.id)
  ) {
    return;
  }
  const path = `farmers/${uid}/conversations/${conversationId}/messages/${message.id}`;
  const payload: Record<string, unknown> = {
    id: message.id,
    ownerId: uid,
    role: message.role,
    text: cleanText(message.text, BLUEPRINT_LIMITS.messageTextMax) || '...',
    language: message.language,
    hasImage: Boolean(message.hasImage),
    technicalTerms: sanitizeTechnicalTerms(message.technicalTerms),
    createdAt: serverTimestamp(),
  };
  if (message.imageLabel) {
    payload.imageLabel = cleanText(message.imageLabel, BLUEPRINT_LIMITS.imageLabelMax);
  }

  try {
    await setDoc(
      doc(db, 'farmers', uid, 'conversations', conversationId, 'messages', message.id),
      payload
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteConversationRecord(
  uid: string,
  conversationId: string
): Promise<void> {
  if (!uid || !isValidFirestoreId(uid) || !isValidFirestoreId(conversationId)) return;
  const path = `farmers/${uid}/conversations/${conversationId}`;
  try {
    const msgsQuery = query(
      collection(db, 'farmers', uid, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(100)
    );
    const snap = await getDocs(msgsQuery);
    if (!snap.empty) {
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
    await deleteDoc(doc(db, 'farmers', uid, 'conversations', conversationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
