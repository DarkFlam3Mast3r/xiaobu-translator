import { patchWord } from '../../../../public/vocabulary';
import React, { useLayoutEffect, useRef, useState } from 'react';
import type { StoreCollectionValue } from '../../../../public/sc-indexed-db';
import AddTag from '../AddTag';
import IconFont from '../../../../components/IconFont';
import Button from '../../../../components/Button';
import { getMessage } from '../../../../public/i18n';
import NoteTextArea from '../NoteTextArea';
import SourceFavicon from '../../../../components/SourceFavicon';
import ListenButton from '../../../../components/ListenButton';
import TranslateResult from '../../../../components/TranslateResult';
import './style.css';

type TranslationsContainerProps = {
    collectionValue: StoreCollectionValue;
    updateCurrentValue: () => void;
};

const TranslationsContainer: React.FC<TranslationsContainerProps> = React.memo(({ collectionValue, updateCurrentValue }) => {
    const [editingNote, setEditingNote] = useState(false);
    const [note, setNote] = useState(collectionValue.note);
    const [deletedNote, setDeletedNote] = useState('');
    const [addingTag, setAddingTag] = useState(false);

    const [problem,setProblem] = useState('');
    const save = async (change: Parameters<typeof patchWord>[1]) => {
        setProblem('');
        try {
            const next = await patchWord(collectionValue.text, change);
            updateCurrentValue();
            if ('previousNote' in change) {
                setNote(next.note);
                setEditingNote(false);
                setDeletedNote(change.note === undefined ? change.previousNote ?? '' : '');
            }
        } catch (e) { setProblem(getMessage((e as Error).message==='CONFLICT' ? 'xbConflict' : 'lookupFailure')); }
    };
    const lastTextRef = useRef<string>(undefined);

    useLayoutEffect(() => {
        if (lastTextRef.current === collectionValue.text) {
            if (!editingNote) { setNote(collectionValue.note); }
            return;
        }
        setProblem('');

        setEditingNote(false);
        setNote(collectionValue.note);
        setDeletedNote('');
        setAddingTag(false);

        lastTextRef.current = collectionValue.text;
    }, [collectionValue, editingNote]);

    return (
        <div className='translations-container'>
            {problem && <p role="alert">{problem}</p>}
            {addingTag && <AddTag
                onClose={() => { setAddingTag(false); }}
                onAdd={(tagName) => {
                    void save({tag:tagName});
                    setAddingTag(false);
                }}
                addedTags={collectionValue.tags}
            />}
            <div className='translations-container__tags'>
                {collectionValue.tags?.map((tagName, i) => (<div
                    key={i}
                    className='tags__item'
                >
                    {tagName}
                    <IconFont
                        iconName='#icon-GoX'
                        onClick={() => {
                            void save({remove:tagName});
                        }}
                    />
                </div>))}
            </div>
            <div className='translations-container__toolbox'>
                <Button
                    variant='text'
                    onClick={() => navigator.clipboard.writeText(collectionValue.text)}
                >
                    <IconFont iconName='#icon-copy' style={{marginRight: '5px'}} />
                    {getMessage('optionsButtonCopy')}
                </Button>
                {note === undefined ? <Button
                    variant='text'
                    onClick={() => {
                        setEditingNote(true);
                    }}
                    disabled={editingNote}
                >
                    <IconFont iconName='#icon-addNote' style={{marginRight: '5px'}} />
                    {getMessage('collectionAddNote')}
                </Button> : <Button
                    variant='text'
                    onClick={() => { setEditingNote(true); }}
                    disabled={editingNote}
                >
                    <IconFont iconName='#icon-edit' style={{marginRight: '5px'}} />
                    {getMessage('collectionEditNote')}
                </Button>}
                <Button
                    variant='text'
                    onClick={() => { setAddingTag(true); }}
                    disabled={addingTag}
                >
                    <IconFont iconName='#icon-tag' style={{marginRight: '5px'}} />
                    {getMessage('collectionAddTag')}
                </Button>
            </div>
            {(editingNote || note !== undefined) ? <NoteTextArea
                editable={editingNote}
                defaultNote={note}
                onSave={nextNote => void save({previousNote:note,note:nextNote})}
                onCancel={() => { setEditingNote(false); setProblem(''); }}
                onDelete={() => void save({previousNote:note})}
            /> : (deletedNote && <div className='translations-container__undo-delete-note'>
                {getMessage('collectionNoteHaveBeenDeleted')}
                <Button
                    variant='text'
                    onClick={() => {
                        void save({ previousNote:undefined, note:deletedNote });
                    }}
                >
                    {getMessage('collectionUndo')}
                </Button>
                <Button
                    variant='icon'
                    onClick={() =>{
                        setDeletedNote('');
                    }}
                >
                    <IconFont iconName='#icon-GoX' />
                </Button>
            </div>)}
            {collectionValue.translations.map(({ source, translateRequest }) => (translateRequest.status === 'finished' && <div
                key={source + collectionValue.text}
                className='translations-container__item'
            >
                <div>
                    <SourceFavicon source={source} className='translations-container__source-favicon' />
                    <ListenButton source={source} text={collectionValue.text} from={translateRequest.result.from} />
                </div>
                <TranslateResult hidePhonetic source={source} translateRequest={translateRequest} />
            </div>))}
        </div>
    );
});

export default TranslationsContainer;
