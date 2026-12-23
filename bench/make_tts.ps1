# Makes test clips whose exact words (and word times) are known. Output: testdata/tts/<id>.wav + .txt + .words.json
param([string]$Out = "$PSScriptRoot\..\testdata\tts")
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force $Out | Out-Null
$fmt = New-Object System.Speech.AudioFormat.SpeechAudioFormatInfo(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
function New-Clip($id, $voice, $rate, $parts) {   # parts: strings = speech, numbers = pause in ms
  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $s.SelectVoice($voice); $s.Rate = $rate
  $script:words = New-Object System.Collections.ArrayList
  $s.add_SpeakProgress({ param($o,$e) [void]$script:words.Add(@{ text=$e.Text; start=$e.AudioPosition.TotalSeconds }) })
  $s.SetOutputToWaveFile("$Out\$id.wav", $fmt)
  $pb = New-Object System.Speech.Synthesis.PromptBuilder; $text = @()
  foreach ($p in $parts) {
    if ($p -is [int]) { $pb.AppendBreak([TimeSpan]::FromMilliseconds($p)) } else { $pb.AppendText($p); $text += $p }
  }
  $s.Speak($pb); $s.Dispose()
  [IO.File]::WriteAllText("$Out\$id.txt", ($text -join ' '))
  [IO.File]::WriteAllText("$Out\$id.words.json", (ConvertTo-Json @($script:words) -Compress))
}
$D='Microsoft David Desktop'; $Z='Microsoft Zira Desktop'
New-Clip 't1_pauses' $D 0 @(
 'Most people start a project with energy, but they finish it with excuses.',250,'The first thing I check is the calendar.',1800,
 'If a task has no date, it never happens.',120,'So we put a date on everything, even the small jobs.',3200,
 'Here is the part that surprised me.',600,'When we measured the work,',900,'half of the time went into looking for files.',150,
 'Not editing.',700,'Not writing.',700,'Just looking for files.',4200,
 'That is why every folder follows the same pattern.',300,'Client first, then project, then version.',1500,
 'You can open any drive in the office',450,'and know exactly where the footage lives.',2500,
 'Now let me tell you about the second problem.',200,'Feedback arrives in five different places.',1100,
 'Some of it is in email,',350,'some of it is in chat,',350,'and some of it is only in somebody''s head.',5000,
 'We fixed that with one shared page.',140,'Every note has a time, a name and a status.',2100,
 'When the status says done, nobody asks again.',800,'It sounds simple because it is simple.',160,'The hard part is doing it every single day.',3600,
 'After three months the numbers were clear.',500,'We delivered forty two videos instead of twenty nine.',1300,
 'Nobody worked longer hours.',250,'We simply stopped losing time between the steps.',2800,
 'My last piece of advice is this.',1000,'Pick one habit,',650,'write it on the wall,',650,'and keep it for ninety days.',1700,
 'Then come back and tell me what changed.',400,'I would love to hear your story.')
New-Clip 't2_retakes' $Z 0 @(
 'Welcome back to the channel.',900,'Today I want to show you how we plan a launch.',1500,
 'The secret is to start with the customer.',1200,'The secret is to start with the customer.',1200,'The secret is to start with the customer.',1600,
 'Once you know who they are, the message becomes easy to write.',700,'We collect ten real questions from ten real buyers.',900,
 'Then we answer them in plain language.',2200,'That gives us the script for the first video.',500,
 'The second video shows the product in use, and the third one asks for the sale.',1400,'Thank you for watching, and I will see you next week.')
New-Clip 't3_stutter' $D 0 @(
 'I think the the biggest mistake is waiting too long.',900,'We we need to ship the first version early.',1100,
 'It was a very very good result for the team.',800,'You know that that decision cost us a month.',1300,
 'No, no, no, that is not what I meant.',900,'I I would rather fix it now than explain it later.',700,'The plan worked, and and everybody was happy.')
New-Clip 't4a' $Z 0 @('This is the first sentence before a long silence.',300,'Remember the number seventeen.')
New-Clip 't4b' $Z 0 @('Now we are back after the quiet part.',300,'The noise starts right after this line.')
New-Clip 't4c' $Z 0 @('This is the final sentence of the recording.')
New-Clip 't5_nonstop' $D 3 @('When you build a team you quickly learn that talent is only one part of the story because the way people talk to each other every morning decides how the rest of the day will go and if the morning starts with confusion then the afternoon turns into repair work and the evening turns into overtime which nobody enjoys and nobody remembers with pride so we changed the way we begin and now each person writes down one goal and one worry before the meeting and we read them together without judging anyone and then we decide who can help and who needs quiet time and what can wait until tomorrow and that small ritual takes less than ten minutes but it saves us hours of guessing and it also shows new people that asking for help is normal here and that nobody is expected to carry a heavy load alone and after a year of doing this we noticed that people stayed longer and argued less and finished more work than any other group in the building and when visitors ask us for the secret they expect a clever tool or an expensive course but we simply show them the wall with the cards and tell them to try it for a month')
New-Clip 't7_retakes2' $D 0 @(
 'Let me show you how the offer works.',2600,'Your first month is completely free.',2800,'Your first month is completely free.',2800,'Your first month is completely free.',3000,
 'After that you can stay, or you can leave with one click.',1200,'There is no contract and no hidden fee.',2400,'If you have a question, send it to our support team and a real person will answer.')
