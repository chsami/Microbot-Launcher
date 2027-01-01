const crypto = require('crypto');

const FIRST = 'adam alex amy anna ben beth cara carl cody cole dan dean drew ella emma erin evan finn gwen hugo iris ivan jack jade jake jane joel josh kate kurt kyle lena leo liam lily luca luke mark max mia mike nate nick nina noah owen paul pete ross ruby ryan sam sara sean seth tess theo toby tom troy will zoe'.split(' ');
const LAST = 'ash bell bird boyd cook cox cruz dale day dean diaz dunn ford fox gray hale hall hart hill holt hope hunt kane kemp kent king knox lane lee long lowe love marsh moss nash neal page park pope reed rice rose ross shaw snow todd vale wade wall ward watt webb west wolf wood wren'
    .split(' ')
    .filter((name) => name.length <= 4);
const LOWER = 'abcdefghijkmnopqrstuvwxyz';
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const PASSWORD_LENGTH = 16;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pick = (from) => from[crypto.randomInt(from.length)];
const capital = (word) => word[0].toUpperCase() + word.slice(1);

const newName = () => `${capital(pick(FIRST))}${capital(pick(LAST))}${crypto.randomInt(1000, 10000)}`;

const newMailbox = () => newName().toLowerCase();

function newPassword() {
    const letters = [pick(LOWER), pick(UPPER), pick(DIGITS)];
    while (letters.length < PASSWORD_LENGTH) letters.push(pick(LOWER + UPPER + DIGITS));
    for (let at = letters.length - 1; at > 0; at--) {
        const other = crypto.randomInt(at + 1);
        [letters[at], letters[other]] = [letters[other], letters[at]];
    }
    return letters.join('');
}

const newBirthDate = () => `${crypto.randomInt(1, 29)} ${pick(MONTHS)} ${crypto.randomInt(1985, 2004)}`;

module.exports = { newName, newMailbox, newPassword, newBirthDate };
