// Four five-second beats per film. All diagrams show workflow states, never simulated output.
export const episodes=[
  ["canvas-in-four-k","Canvas",[
    ["One lamp.\nFour views.","Start with one product photo.","lamp"],
    ["Turn the\ncamera.","Choose New view on its card.\nPick a model for this run.","angles"],
    ["Choose 4K.","On a supported route, Ideogram\ndraws the larger image directly.","resolution"],
    ["Check the\nprofile.","Compare the shade and the cord\nbefore picking your next angle.","lampDetail"],
  ]],
  ["layers-first","FotoField",[
    ["Move the\nsubject.","A scene can become two layers.","layers"],
    ["Select a part.","A rough box picks the object.\nCheck its edges before editing.","clip:layers-and-materials:8"],
    ["Split the\nscene.","Decompose separates the subject\nand starts filling the background.","split"],
    ["Look behind\nthe cutout.","Move it aside and check the fill\nfor leftover shadows.","clip:layers-and-materials:46"],
  ]],
  ["a-frame-to-keep","Film Studio",[
    ["Keep the\nmoment.","Start with a character you saved.","cast"],
    ["Choose a\nview.","Make a set of angles from one\nphoto. Check the face in each.","clip:views-frames-sound:6"],
    ["Wait for\nthe pause.","Stop after she sits down. Modify\ncan use that exact frame.","clip:views-frames-sound:12.7"],
    ["Change\nthe light.","Keep her pose. Add the sound of\nfootsteps to the clip with Clip SFX.","clip:views-frames-sound:17.6"],
  ]],
  ["slim-materials","Ideogram 4.6",[
    ["A new\nsurface.","Keep the shape of the headphones.","phones"],
    ["Try moss.","Keep the desk and the daylight.\nChange just the material.","clip:ideogram-light:0.45"],
    ["Nearly half\nthe weight.","Model data loaded in the test.\nThe edit still uses two networks.","bars:Full:19:Slim:10:GB"],
    ["Test the\nreflection.","Check the handle, its shadow\nand where it meets the cup.","clip:ideogram-light:6.5"],
  ]],
  ["fibo-on-canvas","Fibo 2.0",[
    ["From black\nto copper.","Keep the same speaker and shelf.","speaker"],
    ["Name what\nstays.","Keep the light, shape and wall.\nAsk for brushed copper.","copperReveal"],
    ["A lighter\nedit.","4-bit image and text weights.\nThe prompt writer stays separate.","bars:Original:23:Smaller:17.9:GB"],
    ["Try removal.","Compare the street and windows\nwhere the tram used to be.","tram"],
  ]],
  ["h3-image-lite","H3 Image",[
    ["Can it read\nthe brief?","One portrait. Two printed words.","bread"],
    ["Start with\ntext.","Describe the jacket and the bag.\nPut the exact words in quotes.","words"],
    ["A smaller\nreader.","Text weights for this example.\nReference images need another route.","bars:Full reader:27:Lite:3.2:GB"],
    ["Read the\nbag.","The lettering held. The freckles\nwere faint. Check both at full size.","lettering"],
  ]],
  ["words-to-video","Video",[
    ["Write the\naction.","A fisherman hauls a rope at dawn.","pier"],
    ["Words only.","Use the small reader when there\nis no starting picture.","path:Words:Reader:Video"],
    ["Need a first\nframe?","Use a route that accepts images.\nIts reader needs visual context.","path:Still:Vision:Video"],
    ["Inspect the\nresult.","One frame from a two-second run.\nReview the whole clip for motion.","frame"],
  ]],
  ["a-second-reading","Prompt cache",[
    ["Same words.\nNew seed.","Why read the same prompt twice?","prompt"],
    ["First pass.","Save the text result with its model,\nsettings and input tokens.","path:Words:Read:Save"],
    ["Second pass.","With an exact match, reuse the text.\nThe picture is still drawn again.","path:Match:Cache:Draw"],
    ["One repeat\ntest.","H3 Image on one machine.\nA different model gets a new entry.","bars:First run:28:Repeat:15:s"],
  ]],
  ["after-the-edit","Memory",[
    ["After the\nlast edit.","What still needs to stay in memory?","chair"],
    ["One worker.","100 mask maps shared one worker\nin a CPU browser test.","masks"],
    ["Time to\nlet go.","After one idle minute the worker\nclosed. Two more maps restarted it.","idle"],
    ["A limit for\n3D files.","Downloaded model data has a cap.\nOpen scenes use separate memory.","capacity"],
  ]],
  ["opening-the-studio","Web studio",[
    ["Open the\nstudio.","The page shows a still first.","home"],
    ["Follow the\npointer.","Hover or focus the studio link to\nstart loading its code early.","intent"],
    ["Play what\nyou see.","Clips wait offscreen. Reduced\nmotion keeps the poster still.","screen"],
    ["Visit again.","Public examples can be reused.\nPrivate project data stays separate.","guest"],
  ]],
  ["your-workspace","Account preview",[
    ["Your work.\nYour choice.","A preview of optional accounts.","signin"],
    ["Two spaces.","Signing in opens the linked space.\nGuest files stay in the guest space.","spaces"],
    ["Sharing is\noptional.","Daily activity totals exclude\nprompts and project files.","privacy"],
    ["Still in\npreview.","Account hosting is pending.\nYou can use the guest studio today.","guest"],
  ]],
  ["which-version","Desktop",[
    ["Find your\nversion.","Start with the desktop downloads.","archive"],
    ["Check the\nlabel.","The version, installer and update\nrecord have to agree.","path:Tag:Build:Check"],
    ["Go back.","Open Previous versions. Look for\na package for your platform.","older"],
    ["Source or\ninstaller?","Source is for building. Choose an\ninstaller to run the app directly.","packages"],
  ]],
  ["one-workflow","Inside CreativeField",[
    ["One reader.\nTwo jobs.","A portrait and a film share one step.","pair"],
    ["Describe\nthe job.","The workflow declares its inputs,\nweights and connections.","path:Input:Read:Output"],
    ["Check twice.","Check the template, then check\nthe graph that will actually run.","checks"],
    ["Same rule.\nNew tools.","Keep the reader small all the way\nthrough the final step.","pairEnd"],
  ]],
];
