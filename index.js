const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');

const pino = require('pino');
const axios = require('axios');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');

process.on('uncaughtException', err =>
  console.error('\n🚨 [Uncaught Exception]:', err)
);

process.on('unhandledRejection', err =>
  console.error('\n🚨 [Unhandled Rejection]:', err)
);

// ======================================================
// CONFIGURATION
// ======================================================

const GOOGLE_SHEET_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbx8u48FlP0FEYnkE5bQN-pqk4tmLHglzrHuukJiX3eWOkp_7wi5AgpSMT4UtxSoWMVV/exec';

const SESSIONS_FILE = path.join(__dirname, 'sessions.json');

const PDF_FILE_PATH = path.join(__dirname, 'ROAD to ITALY.pdf');
const PDF_FILE_NAME = 'ROAD to ITALY.pdf';

const TIMEOUT_MINUTES = 10;
const TIMEOUT_MS = TIMEOUT_MINUTES * 60 * 1000;

const SPAM_WINDOW_MS = 1000;

let userSessions = {};
const messageTimestamps = {};

// ======================================================
// RESTORE SESSIONS
// ======================================================

if (fs.existsSync(SESSIONS_FILE)) {
  try {
    userSessions = JSON.parse(
      fs.readFileSync(SESSIONS_FILE, 'utf8')
    );

    console.log('📂 Previous sessions restored successfully.');
  } catch (error) {
    console.error(
      '❌ Error reading session file, starting with empty state:',
      error.message
    );

    userSessions = {};
  }
}

function saveSessions() {
  try {
    fs.writeFileSync(
      SESSIONS_FILE,
      JSON.stringify(userSessions, null, 2)
    );
  } catch (error) {
    console.error('❌ Error saving sessions:', error.message);
  }
}

// ======================================================
// VALIDATION HELPERS
// ======================================================

const isNumber = text => /^\d+$/.test(String(text).trim());

const isValidOption = (text, max) => {
  const value = Number(String(text).trim());

  return (
    Number.isInteger(value) &&
    value >= 1 &&
    value <= max
  );
};

// ======================================================
// REGISTRATION QUESTIONS
// ======================================================

const questions = [
  {
    key: 'name',
    text:
      'أهلاً بك في *ROAD to ITALY*! 🇮🇹✨\n' +
      'نحن هنا لنضعك على أول طريق حلمك بالدراسة في إيطاليا.\n\n' +
      'لنتمكن من مساعدتك بأفضل شكل، نحتاج لبعض التفاصيل البسيطة.\n\n' +
      '👤 *مبدئياً.. ما هو اسمك الثلاثي؟*',
    validate: text => String(text).trim().length >= 5,
    error: '⚠️ الاسم يبدو قصيراً، يرجى كتابة اسمك الثلاثي بوضوح.'
  },
  {
    key: 'age',
    text:
      'مرحباً بك يا [NAME]! 🤩\n\n' +
      '🎂 *كم عمرك الآن؟*\n' +
      '(يرجى كتابة أرقام فقط)',
    validate: text =>
      isNumber(text) &&
      Number(text) >= 15 &&
      Number(text) <= 60,
    error: '⚠️ يرجى كتابة السن كرقم صحيح (مثال: 22).'
  },
  {
    key: 'phone',
    text:
      '📱 *ما هو رقم الموبايل أو الواتساب الأفضل للتواصل معك؟*',
    validate: text => String(text).trim().length >= 10,
    error: '⚠️ يرجى كتابة رقم موبايل صحيح.'
  },
  {
    key: 'governorate',
    text: '🌍 *من أي محافظة أنت؟*',
    validate: text => String(text).trim().length >= 3,
    error: '⚠️ يرجى كتابة اسم المحافظة بشكل واضح.'
  },
  {
    key: 'faculty',
    text: '🏛️ *ما هي كليتك أو تخصصك الدراسي الحالي؟*',
    validate: text => String(text).trim().length >= 3,
    error: '⚠️ يرجى كتابة التخصص بوضوح.'
  },
  {
    key: 'language_cert',
    text:
      '🗣️ *هل تمتلك شهادة لغة معتمدة (مثل IELTS أو TOEFL)؟*\n\n' +
      'يرجى الرد برقم الاختيار:\n\n' +
      '1⃣ نعم، أمتلك شهادة.\n' +
      '2⃣ لا، لا أمتلك.\n' +
      '3⃣ أستعد للامتحان حالياً.',
    validate: text => isValidOption(text, 3),
    error: '⚠️ يرجى كتابة رقم الاختيار الصحيح (1 أو 2 أو 3 فقط).'
  },
  {
    key: 'study_language',
    text:
      '📚 *ما هي لغة دراستك في المرحلة الثانوية أو الجامعية؟*\n\n' +
      '1⃣ اللغة العربية\n' +
      '2⃣ اللغة الإنجليزية',
    validate: text => isValidOption(text, 2),
    error: '⚠️ يرجى كتابة رقم الاختيار (1 أو 2).'
  },
  {
    key: 'goal',
    text:
      '🎯 *ما هو هدفك الأساسي من السفر إلى إيطاليا؟*\n\n' +
      '1⃣ دراسة البكالوريوس\n' +
      '2⃣ دراسة الماجستير\n' +
      '3⃣ التحضير لامتحان IMAT (للطب)',
    validate: text => isValidOption(text, 3),
    error: '⚠️ يرجى كتابة رقم الاختيار (1 أو 2 أو 3).'
  },
  {
    key: 'academic_year',
    text:
      '🎒 *في أي سنة دراسية أنت الآن؟*\n' +
      '(مثال: أولى، ثانية، رابعة، أو متخرج)',
    validate: text => String(text).trim().length >= 3,
    error: '⚠️ يرجى كتابة السنة الدراسية بوضوح.'
  },
  {
    key: 'gpa',
    text:
      '📊 *ما هو تقديرك التراكمي أو الـ GPA تقريباً؟*\n\n' +
      '1⃣ أقل من 2.3\n' +
      '2⃣ من 2.3 إلى 2.9\n' +
      '3⃣ من 3.0 إلى 3.4\n' +
      '4⃣ من 3.5 إلى 4.0',
    validate: text => isValidOption(text, 4),
    error: '⚠️ يرجى كتابة رقم الاختيار من 1 إلى 4.'
  },
  {
    key: 'target_field',
    text:
      '💡 *ما هو المجال الذي تطمح لدراسته في إيطاليا؟*',
    validate: text => String(text).trim().length >= 3,
    error: '⚠️ يرجى كتابة المجال بوضوح.'
  },
  {
    key: 'current_situation',
    text:
      '✍️ *يرجى شرح وضعك الحالي باختصار، وما هي التحديات التي تواجهك؟*',
    validate: text => String(text).trim().length >= 5,
    error: '⚠️ يرجى كتابة تفاصيل أكثر لنتمكن من توجيهك بشكل دقيق.'
  }
];

// ======================================================
// SEND REGISTRATION DATA TO GOOGLE SHEETS
// ======================================================

async function sendDataToSheets(data) {
  const sheetData = {
    ...data,
    chosen_major: null,
    inquiries: null
  };

  const payload = {
    type: 'bot',
    source: 'WhatsApp Bot',
    page: 'whatsapp-bot',
    rawPayload: sheetData,
    ...sheetData,

    name: data.name || '',
    email: data.email || '',
    phone: data.phone || '',
    age: data.age || '',
    governorate: data.governorate || '',
    faculty: data.faculty || '',
    language_cert: data.language_cert || '',
    study_language: data.study_language || '',
    goal: data.goal || '',
    academic_year: data.academic_year || '',
    gpa: data.gpa || '',
    target_field: data.target_field || '',
    chosen_major: null,
    current_situation: data.current_situation || '',
    inquiries: null
  };

  try {
    const response = await axios.post(
      GOOGLE_SHEET_WEBHOOK_URL,
      payload,
      {
        headers: {
          'Content-Type': 'application/json'
        },
        timeout: 25000,
        maxRedirects: 5
      }
    );

    let result = response.data;

    if (typeof result === 'string') {
      try {
        result = JSON.parse(result);
      } catch (_) {
        throw new Error(
          'Google Apps Script returned a non-JSON response.'
        );
      }
    }

    if (
      !result ||
      result.ok !== true ||
      result.type !== 'bot'
    ) {
      throw new Error(
        'Google Apps Script did not confirm saving the bot lead: ' +
        JSON.stringify(result)
      );
    }

    console.log(
      `✅ تم حفظ بيانات ${data.name || 'طالب'} في ` +
      `${result.sheet || 'Google Sheets'} (row ${result.row || '?'})`
    );

    return result;

  } catch (error) {
    console.error(
      '❌ فشل حفظ بيانات الطالب في Google Sheets:',
      error.response?.data || error.message
    );

    throw error;
  }
}

// ======================================================
// SEND ROAD TO ITALY PDF
// ======================================================

async function sendRoadToItalyPDF(sock, sender) {
  try {
    if (!fs.existsSync(PDF_FILE_PATH)) {
      console.error(
        '❌ PDF file not found:',
        PDF_FILE_PATH
      );

      return false;
    }

    const pdfStats = fs.statSync(PDF_FILE_PATH);

    if (pdfStats.size === 0) {
      console.error('❌ PDF file is empty.');
      return false;
    }

    await sock.sendMessage(sender, {
      document: {
        url: PDF_FILE_PATH
      },
      mimetype: 'application/pdf',
      fileName: PDF_FILE_NAME,
      caption:
        '📄 ملف ROAD to ITALY\n\n' +
        'احتفظ بالملف للرجوع إليه عند الحاجة. 🇮🇹'
    });

    console.log(`✅ PDF sent successfully to ${sender}`);

    return true;

  } catch (error) {
    console.error(
      `❌ Failed to send PDF to ${sender}:`,
      error.message
    );

    return false;
  }
}

// ======================================================
// SEND REGISTRATION SUCCESS MESSAGE
// ======================================================

async function sendRegistrationSuccess(sock, sender) {
  // The registration is already saved and marked completed.
  // PDF delivery failure must not affect registration status.

  await sendRoadToItalyPDF(sock, sender);

  await sendTypingAndMessage(
    sock,
    sender,
    '🎉 تم تسجيل بياناتك بنجاح!\n\n' +
    'فريق ROAD to ITALY هيقوم بمراجعة بياناتك والتواصل معاك قريبًا. 🇮🇹'
  );
}

// ======================================================
// SEND WHATSAPP MESSAGE WITH TYPING INDICATOR
// ======================================================

async function sendTypingAndMessage(sock, sender, messageText) {
  try {
    await sock.presenceSubscribe(sender);

    await sock.sendPresenceUpdate('composing', sender);

    await new Promise(resolve => setTimeout(resolve, 1200));

    await sock.sendPresenceUpdate('paused', sender);

    await sock.sendMessage(sender, {
      text: messageText
    });

  } catch (error) {
    try {
      await sock.sendMessage(sender, {
        text: messageText
      });
    } catch (secondError) {
      console.error(
        '❌ فشل في إرسال الرسالة:',
        secondError.message
      );
    }
  }
}

// ======================================================
// WHATSAPP CONNECTION
// ======================================================

async function connectToWhatsApp() {
  console.log('📍 جاري بدأ تشغيل البوت الاحترافي...');

  try {
    const { version } = await fetchLatestBaileysVersion();

    const { state, saveCreds } =
      await useMultiFileAuthState(
        path.join(__dirname, 'road_to_italy_session')
      );

    const sock = makeWASocket({
      version,
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: 'silent' }),
      browser: ['Ubuntu', 'Chrome', '20.0.04'],
      connectTimeoutMs: 60000,
      keepAliveIntervalMs: 10000
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', update => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        console.log(
          '\n✅ QR Code ready. Scan it with WhatsApp.'
        );

        qrcode.generate(qr, {
          small: true
        });
      }

      if (connection === 'close') {
        const errorMsg =
          lastDisconnect?.error?.message ||
          lastDisconnect?.error;

        console.log(
          '\n❌ Connection closed. Reason:',
          errorMsg
        );

        const shouldReconnect =
          lastDisconnect?.error?.output?.statusCode !==
          DisconnectReason.loggedOut;

        if (shouldReconnect) {
          console.log('🔄 Reconnecting automatically...');

          setTimeout(connectToWhatsApp, 2000);
        }

      } else if (connection === 'open') {
        console.log('\n🚀 BOT IS ONLINE AND READY!\n');

        if (fs.existsSync(PDF_FILE_PATH)) {
          console.log('📄 ROAD to ITALY PDF is ready.');
        } else {
          console.error('❌ ROAD to ITALY PDF is missing!');
        }
      }
    });

    // ==================================================
    // INCOMING WHATSAPP MESSAGES
    // ==================================================

    sock.ev.on(
      'messages.upsert',
      async ({ messages, type }) => {
        if (type !== 'notify') return;

        for (const msg of messages) {
          if (
            !msg.message ||
            msg.key.fromMe ||
            msg.key.remoteJid === 'status@broadcast'
          ) {
            continue;
          }

          const sender = msg.key.remoteJid;

          const text =
            msg.message.conversation ||
            msg.message.extendedTextMessage?.text;

          if (!text) continue;

          // ----------------------------------------------
          // IGNORE COMPLETED / HANDOFF SESSIONS
          // ----------------------------------------------

          const existingSession = userSessions[sender];

          if (
            existingSession?.status === 'completed' ||
            existingSession?.status === 'handoff'
          ) {
            continue;
          }

          const now = Date.now();

          // ----------------------------------------------
          // IGNORE RAPID DUPLICATE MESSAGES
          // ----------------------------------------------

          if (
            messageTimestamps[sender] &&
            now - messageTimestamps[sender] < SPAM_WINDOW_MS
          ) {
            continue;
          }

          messageTimestamps[sender] = now;

          const userInput = String(text).trim();

          // ----------------------------------------------
          // RESET COMMAND
          // ----------------------------------------------

          if (userInput === 'reset') {
            delete userSessions[sender];

            saveSessions();

            await sendTypingAndMessage(
              sock,
              sender,
              '🔄 تم إعادة ضبط المحادثة من جديد.'
            );

            continue;
          }

          // ----------------------------------------------
          // SESSION TIMEOUT
          // ----------------------------------------------

          if (userSessions[sender]) {
            const session = userSessions[sender];

            const timeSinceLastActive =
              now - session.lastActive;

            if (
              session.status === 'saving' ||
              session.status === 'save_failed'
            ) {
              session.lastActive = now;
              saveSessions();

            } else if (timeSinceLastActive > TIMEOUT_MS) {
              delete userSessions[sender];
              saveSessions();

            } else {
              session.lastActive = now;
              saveSessions();
            }
          }

          // ----------------------------------------------
          // HUMAN SUPPORT HANDOFF
          // ----------------------------------------------

          if (
            userInput === 'موظف' ||
            userInput === 'دعم'
          ) {
            if (!userSessions[sender]) {
              userSessions[sender] = {
                answers: {},
                lastActive: now
              };
            }

            userSessions[sender].status = 'handoff';
            userSessions[sender].lastActive = now;

            saveSessions();

            await sendTypingAndMessage(
              sock,
              sender,
              '🛑 تم إيقاف المساعد الآلي.\n' +
              'سيقوم أحد مستشاري ROAD to ITALY بالرد عليك في أقرب وقت.'
            );

            continue;
          }

          // ----------------------------------------------
          // CHECK SESSION STATUS AGAIN
          // ----------------------------------------------

          if (
            userSessions[sender]?.status === 'handoff' ||
            userSessions[sender]?.status === 'completed'
          ) {
            continue;
          }

          // ----------------------------------------------
          // START NEW REGISTRATION
          // ----------------------------------------------

          if (!userSessions[sender]) {
            userSessions[sender] = {
              step: 0,
              answers: {},
              status: 'active',
              isConfirming: false,
              failCount: 0,
              lastActive: now
            };

            saveSessions();

            await sendTypingAndMessage(
              sock,
              sender,
              questions[0].text
            );

            continue;
          }

          const session = userSessions[sender];

          // ----------------------------------------------
          // PREVENT MESSAGES DURING SHEET SAVING
          // ----------------------------------------------

          if (session.status === 'saving') {
            await sendTypingAndMessage(
              sock,
              sender,
              '⏳ بياناتك قيد الإرسال بالفعل، برجاء الانتظار لحظة.'
            );

            continue;
          }

          // ----------------------------------------------
          // RETRY FAILED GOOGLE SHEETS SUBMISSION
          // ----------------------------------------------

          if (session.status === 'save_failed') {
            if (userInput === '1') {
              session.status = 'saving';
              session.lastActive = Date.now();

              saveSessions();

              try {
                await sendDataToSheets(session.answers);

                // Mark completed before attempting PDF delivery.
                session.status = 'completed';
                session.lastActive = Date.now();

                saveSessions();

                await sendRegistrationSuccess(sock, sender);

              } catch (error) {
                session.status = 'save_failed';
                session.lastActive = Date.now();

                saveSessions();

                await sendTypingAndMessage(
                  sock,
                  sender,
                  '⚠️ تعذر الإرسال مرة أخرى. أرسل 1 للمحاولة لاحقًا، أو 2 لإعادة التسجيل.'
                );
              }

            } else if (userInput === '2') {
              session.step = 0;
              session.answers = {};
              session.status = 'active';
              session.failCount = 0;
              session.lastActive = Date.now();

              saveSessions();

              await sendTypingAndMessage(
                sock,
                sender,
                'تمام، هنبدأ تسجيل جديد.\n\n' +
                questions[0].text
              );

            } else {
              await sendTypingAndMessage(
                sock,
                sender,
                'يرجى إرسال 1 لإعادة محاولة الإرسال، أو 2 لإعادة إدخال البيانات.'
              );
            }

            continue;
          }

          // ----------------------------------------------
          // GET CURRENT QUESTION
          // ----------------------------------------------

          const currentQuestion = questions[session.step];

          if (!currentQuestion) {
            console.error(
              '❌ Invalid session step for sender:',
              sender
            );

            continue;
          }

          // ----------------------------------------------
          // VALIDATE USER ANSWER
          // ----------------------------------------------

          if (!currentQuestion.validate(userInput)) {
            session.failCount =
              (session.failCount || 0) + 1;

            saveSessions();

            if (session.failCount >= 3) {
              session.status = 'handoff';

              saveSessions();

              await sendTypingAndMessage(
                sock,
                sender,
                '⚠️ يبدو أنك تواجه صعوبة في إدخال البيانات المطلوبة.\n\n' +
                '🛑 تم تحويلك مباشرة إلى أحد مستشارينا البشريين ' +
                'لمساعدتك في إكمال التسجيل بنجاح. انتظرنا قليلاً!'
              );

              continue;
            }

            await sendTypingAndMessage(
              sock,
              sender,
              currentQuestion.error
            );

            continue;
          }

          session.failCount = 0;

          let finalAnswer = userInput;

          // ----------------------------------------------
          // CONVERT NUMBERED ANSWERS
          // ----------------------------------------------

          if (currentQuestion.key === 'language_cert') {
            finalAnswer =
              userInput === '1'
                ? 'يمتلك شهادة'
                : userInput === '2'
                  ? 'لا يمتلك'
                  : 'يستعد للامتحان';
          }

          if (currentQuestion.key === 'study_language') {
            finalAnswer =
              userInput === '1'
                ? 'عربي'
                : 'إنجليزي';
          }

          if (currentQuestion.key === 'goal') {
            finalAnswer =
              userInput === '1'
                ? 'بكالوريوس'
                : userInput === '2'
                  ? 'ماجستير'
                  : 'IMAT';
          }

          if (currentQuestion.key === 'gpa') {
            finalAnswer =
              userInput === '1'
                ? 'أقل من 2.3'
                : userInput === '2'
                  ? '2.3 - 2.9'
                  : userInput === '3'
                    ? '3.0 - 3.4'
                    : '3.5 - 4.0';
          }

          // ----------------------------------------------
          // SAVE ANSWER
          // ----------------------------------------------

          session.answers[currentQuestion.key] = finalAnswer;
          session.step += 1;

          saveSessions();

          // ----------------------------------------------
          // ASK NEXT QUESTION
          // ----------------------------------------------

          if (session.step < questions.length) {
            let nextText = questions[session.step].text;

            if (session.step === 1) {
              const firstName =
                String(session.answers.name || '').trim();

              nextText = nextText.replace(
                '[NAME]',
                firstName
              );
            }

            await sendTypingAndMessage(
              sock,
              sender,
              nextText
            );

          } else {
            // --------------------------------------------
            // FINAL ANSWER: SUBMIT REGISTRATION
            // --------------------------------------------

            session.status = 'saving';
            session.isConfirming = false;
            session.lastActive = Date.now();

            saveSessions();

            try {
              await sendDataToSheets(session.answers);

              // Registration successfully saved.
              // Mark completed before sending the PDF.
              session.status = 'completed';
              session.lastActive = Date.now();

              saveSessions();

              await sendRegistrationSuccess(sock, sender);

            } catch (error) {
              session.status = 'save_failed';
              session.lastActive = Date.now();

              saveSessions();

              await sendTypingAndMessage(
                sock,
                sender,
                '⚠️ حصلت مشكلة أثناء إرسال بياناتك للشيت، ولم نعتبر التسجيل مكتملًا.\n\n' +
                '1⃣ إعادة محاولة الإرسال\n' +
                '2⃣ إعادة إدخال البيانات من البداية'
              );
            }
          }
        }
      }
    );

  } catch (error) {
    console.error(
      '🚨 [Main function error]:',
      error
    );
  }
}

// ======================================================
// START BOT
// ======================================================

connectToWhatsApp();
