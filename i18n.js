/* ============================================================
   I18N — English / Hindi / Assamese strings used across the UI
   ============================================================ */

const I18N = {
  en: {
    welcome_default: "Welcome back! Keep practicing — consistency wins exams.",
    choose_exam: "Choose your exam",
    practice_subject: "Practice by subject",
    full_mixed_test: "Full mixed test",
    full_mixed_desc: "Questions from every subject together — closest to the real exam experience.",
    start_mixed: "Start mixed test",
    resume_unfinished: "You have an unfinished quiz",
    resume: "Resume",
    setup_quiz: "Set up your quiz",
    difficulty: "Difficulty",
    num_questions: "Number of questions",
    timer: "Timer",
    no_timer: "No timer",
    start_quiz: "Start quiz",
    your_score: "Your score",
    review_answers: "Review answers",
    back_home: "Back to home",
    log_out: "Log out",
    leaderboard: "Leaderboard",
  },
  hi: {
    welcome_default: "वापसी पर स्वागत है! निरंतर अभ्यास से परीक्षा में सफलता मिलती है।",
    choose_exam: "अपनी परीक्षा चुनें",
    practice_subject: "विषय अनुसार अभ्यास करें",
    full_mixed_test: "पूर्ण मिश्रित परीक्षा",
    full_mixed_desc: "सभी विषयों के प्रश्न एक साथ — असली परीक्षा जैसा अनुभव।",
    start_mixed: "मिश्रित परीक्षा शुरू करें",
    resume_unfinished: "आपका एक क्विज़ अधूरा है",
    resume: "जारी रखें",
    setup_quiz: "अपना क्विज़ तैयार करें",
    difficulty: "कठिनाई स्तर",
    num_questions: "प्रश्नों की संख्या",
    timer: "टाइमर",
    no_timer: "टाइमर नहीं",
    start_quiz: "क्विज़ शुरू करें",
    your_score: "आपका स्कोर",
    review_answers: "उत्तर देखें",
    back_home: "होम पर वापस जाएं",
    log_out: "लॉग आउट",
    leaderboard: "लीडरबोर्ड",
  },
  as: {
    welcome_default: "পুনৰ স্বাগতম! নিয়মিত অনুশীলনে পৰীক্ষাত সফলতা আনে।",
    choose_exam: "আপোনাৰ পৰীক্ষা বাছনি কৰক",
    practice_subject: "বিষয় অনুসৰি অনুশীলন",
    full_mixed_test: "সম্পূর্ণ মিশ্রিত পৰীক্ষা",
    full_mixed_desc: "সকলো বিষয়ৰ প্রশ্ন একেলগে — বাস্তৱ পৰীক্ষাৰ অনুভূতি।",
    start_mixed: "মিশ্রিত পৰীক্ষা আৰম্ভ কৰক",
    resume_unfinished: "আপোনাৰ এটা কুইজ অসম্পূর্ণ আছে",
    resume: "আগবাঢ়ক",
    setup_quiz: "আপোনাৰ কুইজ সাজু কৰক",
    difficulty: "কঠিনতা",
    num_questions: "প্রশ্নৰ সংখ্যা",
    timer: "টাইমাৰ",
    no_timer: "টাইমাৰ নাই",
    start_quiz: "কুইজ আৰম্ভ কৰক",
    your_score: "আপোনাৰ স্কোৰ",
    review_answers: "উত্তৰ চাওক",
    back_home: "হোমলে ঘুৰি যাওক",
    log_out: "লগ আউট",
    leaderboard: "লিডাৰবোর্ড",
  }
};

function t(key) {
  const lang = (window.currentUser && window.currentUser.language) || 'en';
  return (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
}
