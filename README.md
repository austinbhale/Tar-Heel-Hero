# Tar Heel Hero
#### UNC Enabling Technologies Research Project
Guitar Hero inspired game designed to be accessible for all individuals!

### The Process
* The sound sets the time, so notes stay on the beat on any computer, browser or screen.
* Finds the beat in a recording and writes the notes, or reads Music XML files made from sheet music to use actual notes from songs.
* Rendered a THREE.js scene with moving lines and notes.
* Used Vanilla JS and HTML/CSS for the menu and additional game features.

### Run It
You need [Node.js](https://nodejs.org) 22.15 or newer.

```
npm ci          # once, to download the tools
npm start       # play at http://127.0.0.1:5501, reload the page after a change
npm test
npm run build   # writes bundle.js, stage.js and how-to-play.js in public/assets/js
```

The website serves these three built files, so build and commit them with every change to the code.

### Where Things Are
* `src/`: the code. Each test is next to the file it tests.
* `public/assets/`: styles, fonts, pictures, sounds and songs. Its `js` folder is built from `src/`.
* `index.html` and `instructions.html`: the game and the How to Play page.

### Add a Song
Choose **Add your own song** in the game and pick a music file. Sheet music (`.mxl` or `.musicxml`) is optional. The song stays in your browser.

To give a song to everyone who plays the game:
1. Add it, choose **Edit notes** to check the notes, then **Save as a file** in the **…** menu.
2. Put that file in `public/assets/songs/`, named for example `my-song.json`.
3. List it in `public/assets/songs/index.json`. The `id` is the file name without `.json`, and `cover` can be left out:

```json
{ "id": "my-song", "title": "My Song", "artist": "The Band", "cover": "public/assets/images/my-song.jpg" }
```

Only publish recordings you are allowed to share, and add their credit under Music in `instructions.html`.

### Music
The songs are by Kevin MacLeod ([incompetech.com](https://incompetech.com)), Shane Ivers ([silvermansound.com](https://www.silvermansound.com)) and Linh Hương Linux ([archive.org](https://archive.org/details/linhhuong-prior-art-lh26-diz-1001)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The full credits are at the end of the How to Play page. The MIT license of this project does not cover them.

### Gameplay Trailer
[![Tar Heel Hero Gameplay](https://img.youtube.com/vi/xTvAktLgn-E/0.jpg)](https://www.youtube.com/watch?v=xTvAktLgn-E)
