# Google Workspace, Maps & Cloud Billing / SQL Audit Report
**Project ID:** `glass-expanse-q01dl`  
**Firestore Database:** `ai-studio-omniagent-544ae598-3c99-4d05-9871-8386e31be4c4`  
**Audit Date:** 2026-11-16

---

## 1. कार्यकारी सारांश (Executive Summary)
- **Cloud SQL उपयोग स्थिति:** इस पूरे ऐप (`package.json`, `server.ts`, `src/`) में **कोई भी इंटीग्रेशन Cloud SQL (`PostgreSQL` / `MySQL` / `Drizzle` / `Prisma`) का इस्तेमाल नहीं करता है।**
  - डेटाबेस व मेमोरी स्टोरेज के लिए केवल **Firebase Firestore (Free/Spark-compatible)**, लोकल **Chroma Vector JSON (`/.chroma-vector-store.json`)**, ब्राउज़र **IndexedDB (`localforage`)**, और **`localStorage`** उपयोग हो रहे हैं।
- **क्लाउड बिलिंग (Cloud Billing) और फेल होने वाले इंटीग्रेशन:** कुल 4 Google इंटीग्रेशन (और 1 इमेज बैकअप इंजन) ऐसे हैं जो या तो **अनिवार्य Google Cloud Billing** माँगते हैं, या **Paid Google Workspace Enterprise अकाउंट** न होने के कारण बार-बार एरर/बिलिंग प्रॉम्प्ट देते हैं।
- **वेब सर्च ग्राउंडिंग:** ऐप वेब सर्च के लिए Google Search Grounding नहीं, बल्कि **Tavily Search API** (`server.ts -> fetchTavilyResearch`) का इस्तेमाल करता है (जो बिल्कुल अलग और फ्री-टियर-फ्रेंडली है)।

---

## 2. ग्रुप A: वे इंटीग्रेशन जो Cloud Billing माँगते थे या Paid Workspace के बिना काम नहीं करते (स्थायी रूप से हटाए गए ✅)

> **कार्रवाई पूर्ण (Action Taken):** उपरोक्त सभी 5 इंटीग्रेशन्स व उनके API/UI/OAuth स्कोप्स को ऐप से स्थायी रूप से बंद कर दिया गया है ताकि Cloud Billing या Enterprise एरर कभी न आएँ।

| # | इंटीग्रेशन / फ़ाइल | मुख्य समस्या (Root Cause) | बिलिंग / एंटरप्राइज आवश्यकता | वर्तमान स्थिति |
|---|---|---|---|---|
| **1** | **Google Maps Platform** (`GoogleMapsExplorer.tsx`, `/api/maps/config`) | Active Cloud Billing Account अनिवार्य (`BillingNotEnabledMapError` / `OverQuotaMapError`) | Cloud Billing Account अनिवार्य | ❌ **स्थायी रूप से हटाया गया** |
| **2** | **Google Keep API** (`GoogleKeepManager.tsx`, `googleKeep.ts`) | पर्सनल `@gmail.com` अकाउंट्स के लिए उपलब्ध नहीं | Paid Workspace Enterprise | ❌ **स्थायी रूप से हटाया गया** |
| **3** | **Google Chat API** (`GoogleChatManager.tsx`, `googleChat.ts`) | Organizational Account + Chat App Bot अनिवार्य | Paid Google Workspace + Bot | ❌ **स्थायी रूप से हटाया गया** |
| **4** | **Google Meet REST API** (`GoogleMeetManager.tsx`, `googleMeet.ts`) | लिस्टिंग एंडपॉइंट अनुपलब्ध + Workspace लाइसेंस समस्या | Paid Google Workspace | ❌ **स्थायी रूप से हटाया गया** |
| **5** | **Google Imagen 3** (`imagen-3.0-generate-002`) | Free-tier Gemini Key पर कोटा 0 | Paid Gemini Billing Tier | ❌ **स्थायी रूप से हटाया गया** |

---

## 3. ग्रुप B: फ्री (No Cloud Billing / No Cloud SQL) Google इंटीग्रेशन — सुरक्षित व हार्डन्ड ✅

ये सभी इंटीग्रेशन **100% फ़्री Google OAuth टियर** पर काम करते हैं और **Cloud SQL का बिल्कुल इस्तेमाल नहीं करते**। सभी में क्रॉस-स्क्रीन शेयर-ऑथ (`subscribeToAuth`) और 401 टोकन-एक्सपायरी ऑटो-रिकवरी सक्षम की गई है:

| # | इंटीग्रेशन / फ़ाइल | स्कोप्स / सेवा | Cloud SQL? | फ्री टियर स्थिति व नोट्स |
|---|---|---|---|---|
| **1** | **Google Docs & Drive**<br>`GoogleDocsManager.tsx`, `src/lib/googleDocs.ts` | `drive.file`, `drive.readonly`, `documents` | ❌ नहीं | **फ्री (Free API Quota)**। ड्राफ्ट ऑटो-सेव के लिए Firestore + `localStorage` उपयोग करता है। |
| **2** | **Gmail Workspace**<br>`GoogleGmailManager.tsx`, `src/lib/googleGmail.ts` | `gmail.readonly`, `gmail.send`, `gmail.modify` | ❌ नहीं | **फ्री**। ईमेल पढ़ने, खोजने और यूज़र कन्फ़र्मेशन के साथ भेजने में कार्यरत। |
| **3** | **Google Calendar**<br>`GoogleCalendarManager.tsx`, `src/lib/googleCalendar.ts` | `calendar.events`, `calendar.readonly` | ❌ नहीं | **फ्री**। *(यदि GCP प्रोजेक्ट में Calendar API Enabled न हो तो सहज स्थानीय मोड फ़ॉलबैक उपलब्ध है; API Enable करना फ्री है।)* |
| **4** | **Google Tasks**<br>`GoogleTasksManager.tsx`, `src/lib/googleTasks.ts` | `tasks` | ❌ नहीं | **फ्री**। पूरी तरह क्लाइंट-साइड OAuth टोकन पर कार्यरत। |
| **5** | **Google Slides**<br>`GoogleSlidesManager.tsx`, `src/lib/googleSlides.ts` | `presentations`, `drive.readonly` | ❌ नहीं | **फ्री**। प्रेज़ेंटेशन बनाने व पढ़ने के लिए कार्यरत। |
| **6** | **Google Forms**<br>`GoogleFormsManager.tsx`, `src/lib/googleForms.ts` | `forms.body`, `forms.responses.readonly`, `drive.readonly` | ❌ नहीं | **फ्री**। फ़ॉर्म बनाने व रिस्पॉन्स देखने के लिए कार्यरत। |
| **7** | **Google Contacts (People API)**<br>`GoogleContactsManager.tsx`, `src/lib/googleContacts.ts` | `contacts` | ❌ नहीं | **फ्री**। लॉगिन न होने पर लोकल कॉन्टैक्ट्स फ़ॉलबैक भी मौजूद। |
| **8** | **Google Classroom**<br>`GoogleClassroomManager.tsx`, `src/lib/googleClassroom.ts`, `server.ts` | `classroom.courses.readonly`, `coursework.me.readonly`, `announcements.readonly`, `rosters.readonly` | ❌ नहीं | **फ्री**। *(GCP Console में `classroom.googleapis.com` Enabled होने पर लाइव सिंक; 401/403 त्रुटि स्पष्ट हैंडलिंग के साथ।)* |
| **9** | **Firebase Auth & Cloud Firestore**<br>`src/lib/firebase.ts`, `firebase-applet-config.json` | लॉगिन व ड्राफ्ट/प्रोफ़ाइल स्टोरेज | ❌ नहीं | **फ्री Spark टियर कोटा** के अंतर्गत कार्यरत। |

---

## 4. OAuth स्कोप स्वच्छता (Scope Synchronization)
- `src/lib/googleDocs.ts` की `GOOGLE_WORKSPACE_SCOPES` सूची तथा AI Studio OAuth क्लाइंट से **`chat.spaces`, `chat.messages`, `meetings.space.created`, और `meetings.space.readonly`** को हटा दिया गया है।
- अब Google Sign-In केवल ऊपर सूचीबद्ध 9 सुरक्षित और फ़्री Workspace सेवाओं के लिए ही अनुमति माँगता है।
